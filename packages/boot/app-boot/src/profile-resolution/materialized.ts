/** Filesystem-backed runtime resolution for Node releases without usable internal module-loader hooks. */

import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import type { RuntimeResolution } from '../profile.ts'

/** Directory inside a profile that owns materialized bundle-package links. */
const OWNED_MODULES_DIR = '.dsh-module-fallback'

function canonicalPath(path: string): string {
  try {
    return realpathSync.native(path)
  } catch (_error) {
    // A target may disappear concurrently; the lexical path still identifies the intended entry.
    return resolve(path)
  }
}

function linkResolvesTo(link: string, target: string): boolean {
  return canonicalPath(link) === canonicalPath(target)
}

/**
 * Ensure one directory link points at `target` without replacing a non-link entry.
 * @param link - symlink or Windows junction path to create or repair.
 * @param target - existing directory the link must select.
 * @returns whether the link now selects `target`.
 */
function ensureDirectoryLink(link: string, target: string): boolean {
  mkdirSync(dirname(link), { recursive: true })
  let stat
  try {
    stat = lstatSync(link)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    stat = undefined
  }
  if (stat !== undefined) {
    if (!stat.isSymbolicLink()) return false
    if (linkResolvesTo(link, target)) return true
    unlinkSync(link)
  }
  try {
    symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || linkResolvesTo(link, target)) throw error
    // A dangling junction can report ENOENT from lstat yet still occupy the path; replace it once.
    try {
      unlinkSync(link)
    } catch (unlinkError) {
      if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError
    }
    symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  }
  return true
}

function removeDirectoryLink(link: string): void {
  try {
    if (lstatSync(link).isSymbolicLink()) unlinkSync(link)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

/** Bare package names represented by entries below one `node_modules` directory. */
function packageNamesUnder(modulesDir: string): string[] {
  let entries
  try {
    entries = readdirSync(modulesDir, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const names: string[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('@') && entry.isDirectory()) {
      let scoped
      try {
        scoped = readdirSync(join(modulesDir, entry.name), { withFileTypes: true })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      for (const child of scoped) names.push(`${entry.name}/${child.name}`)
    } else {
      names.push(entry.name)
    }
  }
  return names
}

function packageDirFromAnchor(anchor: string, packageName: string): string | undefined {
  for (const searchPath of createRequire(anchor).resolve.paths(packageName) as string[]) {
    const candidate = join(searchPath, packageName)
    if (existsSync(join(candidate, 'package.json'))) return candidate
  }
  return undefined
}

/** Packages that only the active profile must see, including rows bound to one bundle copy. */
function buildProfileLinks(resolution: RuntimeResolution): Map<string, string> {
  const links = new Map<string, string>()
  const installationDirs = new Map<string, string>()
  for (const entry of resolution.entries) {
    if (entry.scope === 'installation') installationDirs.set(entry.name, entry.packageDir)
    else links.set(entry.name, entry.packageDir)
  }
  for (const plugin of resolution.bundlePlugins ?? []) {
    const dir = packageDirFromAnchor(join(plugin.bundleDir, 'package.json'), plugin.name)
    if (dir === undefined) continue
    const installation = installationDirs.get(plugin.name)
    if (installation === undefined || canonicalPath(installation) !== canonicalPath(dir)) links.set(plugin.name, dir)
  }
  return links
}

function reconcileProfileLinks(profileDir: string, desired: ReadonlyMap<string, string>): void {
  const profileModules = join(profileDir, 'node_modules')
  const ownedModules = join(profileDir, OWNED_MODULES_DIR, 'node_modules')
  for (const name of packageNamesUnder(ownedModules)) {
    if (desired.has(name)) continue
    const profileLink = join(profileModules, name)
    const ownedLink = join(ownedModules, name)
    try {
      if (lstatSync(profileLink).isSymbolicLink() && linkResolvesTo(profileLink, ownedLink)) unlinkSync(profileLink)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    removeDirectoryLink(ownedLink)
  }
  for (const [name, target] of desired) {
    const ownedLink = join(ownedModules, name)
    if (!ensureDirectoryLink(ownedLink, target)) continue
    const profileLink = join(profileModules, name)
    let existing
    try {
      existing = lstatSync(profileLink)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      existing = undefined
    }
    if (existing === undefined) ensureDirectoryLink(profileLink, ownedLink)
    else if (existing.isSymbolicLink() && linkResolvesTo(profileLink, ownedLink)) ensureDirectoryLink(profileLink, ownedLink)
  }
}

/** Remove a legacy packaged module proxy that occupied the shared resolution layer. */
function removeLegacyProxy(link: string): boolean {
  try {
    if (!lstatSync(link).isDirectory()) return false
    const manifest = JSON.parse(readFileSync(join(link, 'package.json'), 'utf8')) as {
      dsh?: { moduleFallback?: { targets?: Record<string, string> } }
    }
    if (manifest.dsh?.moduleFallback?.targets === undefined) return false
    rmSync(link, { recursive: true, force: true })
    return true
  } catch (_error) {
    // A missing or non-manifest directory is not a dsh-managed proxy.
    return false
  }
}

/**
 * Materialize one runtime resolution as directory links under the profiles tree and the active profile.
 * The links make Node's native CommonJS and ESM lookup select the same package directories as the interception
 * layer when this Node release exposes no internal loader hooks.
 * @param resolution - complete package table and profile scope to publish.
 */
export function materializeRuntimeResolution(resolution: RuntimeResolution): void {
  const sharedModules = join(resolution.profilesDir, 'node_modules')
  for (const entry of resolution.entries) {
    if (entry.scope !== 'installation') continue
    const link = join(sharedModules, entry.name)
    let existing
    try {
      existing = lstatSync(link)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      existing = undefined
    }
    if (existing !== undefined && !existing.isSymbolicLink() && removeLegacyProxy(link)) existing = undefined
    if (existing?.isSymbolicLink() === false) continue
    ensureDirectoryLink(link, entry.packageDir)
  }
  if (resolution.profileDir !== undefined) {
    reconcileProfileLinks(resolution.profileDir, buildProfileLinks(resolution))
  }
}
