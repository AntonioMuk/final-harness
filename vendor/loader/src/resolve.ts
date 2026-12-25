import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import module from 'node:module'
import path from 'node:path'
import timers from 'node:timers/promises'
import url from 'node:url'
import type { Dict } from '@deepseek-ai/cosmokit'

/** Resolve a specifier to its URL in one configuration project. */
export type Resolve = (specifier: string) => string

const ESM_CONDITIONS = new Set(['node', 'import', 'default'])

interface PackageManifest {
  name?: unknown
  exports?: unknown
  imports?: unknown
}

function hasNativeResolve() {
  return typeof Reflect.get(import.meta, 'resolve') === 'function'
}

function readPackageManifest(filename: string): PackageManifest | undefined {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8')) as PackageManifest
  } catch {
    // Absent or malformed manifests keep native resolution diagnostics.
    return undefined
  }
}

function splitPackageSpecifier(specifier: string) {
  const parts = specifier.split('/')
  if (specifier.startsWith('@')) {
    if (parts.length < 2) return
    return {
      name: parts.slice(0, 2).join('/'),
      subpath: parts.length > 2 ? `./${parts.slice(2).join('/')}` : '.',
    }
  }
  return {
    name: parts[0],
    subpath: parts.length > 1 ? `./${parts.slice(1).join('/')}` : '.',
  }
}

function resolveTarget(target: unknown, pattern: string | undefined, conditions: ReadonlySet<string>): string | null | undefined {
  if (target === null) return null
  if (typeof target === 'string') {
    return pattern === undefined ? target : target.split('*').join(pattern)
  }
  if (Array.isArray(target)) {
    for (const item of target) {
      const resolved = resolveTarget(item, pattern, conditions)
      if (resolved !== undefined && resolved !== null) return resolved
    }
    return null
  }
  if (typeof target !== 'object') return undefined
  for (const [key, value] of Object.entries(target)) {
    if (key !== 'default' && !conditions.has(key)) continue
    const resolved = resolveTarget(value, pattern, conditions)
    if (resolved !== undefined) return resolved
  }
  return undefined
}

function lookupMapTarget(map: Record<string, unknown>, key: string) {
  if (Object.hasOwn(map, key)) return { value: map[key], pattern: undefined }
  let best: { value: unknown; prefix: string; suffix: string } | undefined
  for (const [candidate, value] of Object.entries(map)) {
    const star = candidate.indexOf('*')
    if (star < 0) continue
    const prefix = candidate.slice(0, star)
    const suffix = candidate.slice(star + 1)
    if (key.length < prefix.length + suffix.length || !key.startsWith(prefix) || !key.endsWith(suffix)) continue
    if (best === undefined || prefix.length > best.prefix.length) best = { value, prefix, suffix }
  }
  if (best === undefined) return
  return {
    value: best.value,
    pattern: key.slice(best.prefix.length, key.length - best.suffix.length),
  }
}

function packagePathError(manifestPath: string, subpath: string, parent: string) {
  const error = new Error(`Package subpath '${subpath}' is not defined by "exports" in ${manifestPath} imported from ${parent}`) as NodeJS.ErrnoException
  error.code = 'ERR_PACKAGE_PATH_NOT_EXPORTED'
  return error
}

function moduleNotFound(specifier: string, parent: string) {
  const error = new Error(`Cannot find package '${specifier}' imported from ${parent}`) as NodeJS.ErrnoException
  error.code = 'ERR_MODULE_NOT_FOUND'
  return error
}

function resolveExports(
  packageDir: string, manifest: PackageManifest, manifestPath: string, subpath: string, parent: string,
): string {
  const exportsField = manifest.exports
  let map: Record<string, unknown>
  if (exportsField !== null && typeof exportsField === 'object' && !Array.isArray(exportsField)
    && Object.keys(exportsField).some(key => key.startsWith('.'))) {
    map = exportsField as Record<string, unknown>
  } else {
    map = { '.': exportsField }
  }
  const matched = lookupMapTarget(map, subpath)
  const resolved = matched === undefined ? undefined : resolveTarget(matched.value, matched.pattern, ESM_CONDITIONS)
  if (typeof resolved !== 'string' || !resolved.startsWith('./')) throw packagePathError(manifestPath, subpath, parent)
  return url.pathToFileURL(path.resolve(packageDir, resolved)).href
}

function resolveImports(
  scopeDir: string, manifest: PackageManifest | undefined, specifier: string, parent: string,
  resolveBareTarget: (specifier: string) => string,
): string | undefined {
  if (manifest?.imports === null || typeof manifest?.imports !== 'object') return
  const map = manifest.imports as Record<string, unknown>
  const matched = lookupMapTarget(map, specifier)
  const resolved = matched === undefined ? undefined : resolveTarget(matched.value, matched.pattern, ESM_CONDITIONS)
  if (typeof resolved !== 'string') return
  if (resolved.startsWith('./') || resolved.startsWith('../')) {
    return url.pathToFileURL(path.resolve(scopeDir, resolved)).href
  }
  if (resolved.startsWith('#')) return resolveImports(scopeDir, manifest, resolved, parent, resolveBareTarget)
  return resolveBareTarget(resolved)
}

/**
 * Resolve specifiers with `require.resolve` conditions where available and a package-exports reader for
 * `import`-only targets. Used on Node releases whose one-argument `import.meta.resolve` is absent.
 */
function createLegacyResolve(scope: string): Resolve | undefined {
  let require: ReturnType<typeof module.createRequire>
  try {
    require = module.createRequire(path.join(scope, 'package.json'))
  } catch {
    // A host without Node's module loader (the browser shell) keeps its native import fallback.
    return undefined
  }
  const scopeManifest = readPackageManifest(path.join(scope, 'package.json'))
  const parent = url.pathToFileURL(path.join(scope, 'package.json')).href

  const resolveBare = (specifier: string): string => {
    try {
      const resolved = require.resolve(specifier)
      return resolved.startsWith('node:') ? resolved : url.pathToFileURL(resolved).href
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'MODULE_NOT_FOUND') throw moduleNotFound(specifier, parent)
      if (code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error
    }
    const parsed = splitPackageSpecifier(specifier)
    if (parsed === undefined) throw moduleNotFound(specifier, parent)
    let packageDir: string | undefined
    if (scopeManifest?.name === parsed.name) {
      packageDir = scope
    } else {
      for (const searchPath of require.resolve.paths(parsed.name) ?? []) {
        const candidate = path.join(searchPath, parsed.name)
        if (fs.existsSync(path.join(candidate, 'package.json'))) {
          packageDir = candidate
          break
        }
      }
    }
    if (packageDir === undefined) throw moduleNotFound(specifier, parent)
    const manifestPath = path.join(packageDir, 'package.json')
    return resolveExports(packageDir, readPackageManifest(manifestPath) ?? {}, manifestPath, parsed.subpath, parent)
  }

  return (specifier) => {
    if (/^(?:node|file|data|https?):/.test(specifier)) return specifier
    if (specifier.startsWith('#')) {
      try {
        return url.pathToFileURL(require.resolve(specifier)).href
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ERR_PACKAGE_IMPORT_NOT_DEFINED' || code === 'ERR_MODULE_NOT_FOUND') throw error
        if (code === 'MODULE_NOT_FOUND' && scopeManifest?.imports === undefined) throw moduleNotFound(specifier, parent)
      }
      const resolved = resolveImports(scope, scopeManifest, specifier, parent, resolveBare)
      if (resolved === undefined) throw moduleNotFound(specifier, parent)
      return resolved
    }
    if (specifier.startsWith('.') || specifier.startsWith('/')) {
      return url.pathToFileURL(require.resolve(specifier)).href
    }
    return resolveBare(specifier)
  }
}

// Order matters: the directory ignores itself before the helper appears in it.
const HELPER_FILES = {
  '.gitignore': '# created by cordis automatically\n*\n',
  // The one-argument form of `import.meta.resolve` anchors on this file, so
  // resolution happens in the project scope. A resolve call also survives a
  // bundling host, which transforms modules inside its root and redirects the
  // `import()` in them to its own resolver.
  'resolve.mjs': 'export default (specifier) => import.meta.resolve(specifier)\n',
}

const cache: Dict<Promise<Resolve | undefined>> = Object.create(null)

const RENAME_RETRIES = 10
const RENAME_BACKOFF = 20

/**
 * On Windows a rename over a file that another process holds open fails with
 * one of these; the lock is normally gone within milliseconds.
 */
function isTransientRenameError(error: unknown) {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'EACCES' || code === 'EPERM' || code === 'EBUSY'
}

/** Nearest ancestor of `dir` that owns a `package.json`, if any. */
function findScope(dir: string) {
  while (true) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return
    dir = parent
  }
}

function resolveScope(baseUrl: string | undefined) {
  if (!baseUrl) return
  let dir: string
  try {
    dir = url.fileURLToPath(new URL('.', baseUrl))
  } catch {
    return
  }
  return findScope(path.resolve(dir))
}

async function write(filename: string, content: string) {
  // The helper content is constant; skipping an identical rewrite avoids
  // repeating the rename that another process may have blocked.
  if (await fsPromises.readFile(filename, 'utf8').catch(() => undefined) === content) return
  // Another process may be writing the same path; `rename` is atomic, so a
  // concurrent reader only ever observes the complete helper.
  const temp = `${filename}.${process.pid}`
  await fsPromises.writeFile(temp, content)
  for (let attempt = 0; ; attempt++) {
    try {
      await fsPromises.rename(temp, filename)
      return
    } catch (error) {
      if (attempt >= RENAME_RETRIES || !isTransientRenameError(error)) {
        await fsPromises.rm(temp, { force: true }).catch(() => {})
        throw error
      }
    }
    await timers.setTimeout(RENAME_BACKOFF * (attempt + 1))
  }
}

async function _createResolve(scope: string): Promise<Resolve | undefined> {
  const dir = path.join(scope, '.cordis')
  try {
    await fsPromises.mkdir(dir, { recursive: true })
    for (const [name, content] of Object.entries(HELPER_FILES)) {
      await write(path.join(dir, name), content)
    }
  } catch {
    // Read-only filesystems are legitimate; the caller falls back to a native `import()`.
    return
  }
  const helperUrl = url.pathToFileURL(path.join(dir, 'resolve.mjs')).href
  return (await import(/* @vite-ignore */ helperUrl)).default
}

/**
 * Create or reuse a native ESM resolver anchored in the config project's package scope.
 * @param baseUrl Config file URL; absent, non-file or unscoped URLs cannot supply a resolver.
 * @returns The project resolver, or undefined when no package scope exists or its helper cannot be written.
 */
export async function createResolve(baseUrl: string | undefined) {
  const scope = resolveScope(baseUrl)
  if (!scope) return
  if (!hasNativeResolve()) return createLegacyResolve(scope)
  const resolve = await (cache[scope] ??= _createResolve(scope))
  // A scope that cannot be prepared may succeed on a later attempt.
  if (!resolve) delete cache[scope]
  return resolve
}
