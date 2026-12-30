/** Filesystem-backed runtime resolution for Node releases without usable internal module-loader hooks. */

import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import type { RuntimeResolution } from '../profile.ts'

/** Directory inside a profile that owns materialized bundle-package links. */
const OWNED_MODULES_DIR = '.dsh-module-fallback'
const OWNED_PEER_LINKS_FILE = 'owned-peer-links.json'
const PACKAGE_NAME = /^(?:@[^/\\]+\/)?[^@/\\]+$/u

/** Peer links created below linked roots, keyed by link path; the list lets removed roots drop them again. */
type OwnedPeerLinks = Map<string, string>

/** Read the peer package names a directory's manifest declares. */
function manifestPeers(directory: string): string[] {
  try {
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
      peerDependencies?: unknown
    }
    const peers = manifest.peerDependencies
    if (peers === null || typeof peers !== 'object' || Array.isArray(peers)) return []
    return Object.keys(peers).filter(name => PACKAGE_NAME.test(name))
  } catch (_error) {
    // An unreadable manifest declares no peers; Node reports its own manifest errors.
    return []
  }
}

function readOwnedPeerLinks(file: string): OwnedPeerLinks {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(raw)) return new Map()
    const owned: OwnedPeerLinks = new Map()
    for (const entry of raw as readonly unknown[]) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
      const record = entry as Record<string, unknown>
      const link = record.link
      const target = record.target
      if (typeof link === 'string' && typeof target === 'string') owned.set(link, target)
    }
    return owned
  } catch (_error) {
    return new Map()
  }
}

function writeOwnedPeerLinks(file: string, owned: OwnedPeerLinks): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify([...owned].map(([link, target]) => ({ link, target }))))
}

/**
 * Node's ESM interception layer maps a linked package's declared peer dependencies to the
 * profile's runtime packages. Releases without those hooks need the same mapping on disk:
 * without it, a linked plugin outside the profile tree cannot import a hosted peer such as
 * `@deepseek-ai/schemastery` and its rows never start.
 */
function materializeLinkedRootPeers(resolution: RuntimeResolution): void {
  const registry = join(resolution.profilesDir, OWNED_MODULES_DIR, OWNED_PEER_LINKS_FILE)
  const owned = readOwnedPeerLinks(registry)
  const entries = new Map(resolution.entries.map(entry => [entry.name, entry.packageDir]))
  const desired = new Set<string>()
  for (const root of resolution.linkedRoots) {
    for (const peer of manifestPeers(root.realPath)) {
      const target = entries.get(peer)
      if (target === undefined) continue
      const link = join(root.realPath, 'node_modules', ...peer.split('/'))
      desired.add(link)
      let existing
      try {
        existing = lstatSync(link)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') continue
        existing = undefined
      }
      if (existing === undefined) {
        try {
          if (ensureDirectoryLink(link, target)) owned.set(link, target)
        } catch (_error) {
          // A read-only linked package keeps native resolution; do not fail profile publication for it.
        }
      } else if (existing.isSymbolicLink() && linkResolvesTo(link, target)) {
        owned.set(link, target)
      }
    }
  }
  for (const [link, target] of owned) {
    if (desired.has(link)) continue
    try {
      if (lstatSync(link).isSymbolicLink() && linkResolvesTo(link, target)) unlinkSync(link)
    } catch (_error) {
      // The linked package or its peer link disappeared with the root.
    }
    owned.delete(link)
  }
  try {
    writeOwnedPeerLinks(registry, owned)
  } catch (_error) {
    // A profile without writable cache space still uses the links already in place.
  }
}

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
    if (existing === undefined || (existing.isSymbolicLink() && linkResolvesTo(profileLink, ownedLink))) {
      ensureDirectoryLink(profileLink, ownedLink)
    }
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
  materializeLinkedRootPeers(resolution)
}
