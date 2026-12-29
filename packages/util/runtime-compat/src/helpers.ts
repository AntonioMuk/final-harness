/** Shared compatibility helpers for Host runtimes older than Node 24 / Electron 44. */

import { createRequire, isBuiltin } from 'node:module'
import { readdirSync, realpathSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const requireBuiltin = createRequire(import.meta.url)

/**
 * Resolve a module specifier from a caller URL like Node 20+ `import.meta.resolve`.
 * @param specifier - Bare package name, subpath, or builtin identifier.
 * @param parentURL - Caller module URL; defaults to this package.
 * @returns The resolved file URL or builtin identifier.
 */
export function resolveModuleUrl(specifier: string, parentURL: string | URL = import.meta.url): string {
  if (isBuiltin(specifier)) return specifier.startsWith('node:') ? specifier : `node:${specifier}`
  const from = createRequire(parentURL)
  return pathToFileURL(from.resolve(specifier)).href
}

/**
 * Return the file path of the module identified by a file URL.
 * @param url - Module URL.
 * @returns The decoded filesystem path.
 */
export function moduleFilename(url: string): string {
  return fileURLToPath(url)
}

/**
 * Return the directory path of the module identified by a file URL.
 * @param url - Module URL.
 * @returns The decoded parent directory path.
 */
export function moduleDirname(url: string): string {
  return join(fileURLToPath(url), '..')
}

/**
 * Report whether a module URL is the process entry point.
 * @param url - Module URL.
 * @returns True when the module is the current process entry point.
 */
export function isMainModule(url: string): boolean {
  const entry = process.argv[1]
  if (entry === undefined) return false
  try {
    const modulePath = fileURLToPath(url)
    const entryPath = resolve(entry)
    if (modulePath === entryPath) return true
    if (process.platform === 'win32' && modulePath.toLowerCase() === entryPath.toLowerCase()) return true
    return realpathSync.native(modulePath) === realpathSync.native(entryPath)
  } catch {
    return false
  }
}

interface CloneableTypedArray extends ArrayBufferView {
  readonly length: number
  readonly constructor: new (buffer: ArrayBufferLike, byteOffset?: number, length?: number) => ArrayBufferView
}

function cloneDataProperty(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value, writable: true, enumerable: true, configurable: true,
  })
}

function cloneValue(value: unknown, seen: Map<object, unknown>): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') {
      const error = new Error(`Value of type ${typeof value} cannot be structured-cloned`)
      error.name = 'DataCloneError'
      throw error
    }
    return value
  }
  const existing = seen.get(value)
  if (existing !== undefined) return existing
  if (value instanceof Date) return new Date(value.getTime())
  if (value instanceof RegExp) {
    const copy = new RegExp(value.source, value.flags)
    copy.lastIndex = value.lastIndex
    return copy
  }
  if (value instanceof ArrayBuffer) {
    const existingBuffer = seen.get(value)
    if (existingBuffer !== undefined) return existingBuffer
    const copy = value.slice(0)
    seen.set(value, copy)
    return copy
  }
  if (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer) {
    const copy = new SharedArrayBuffer(value.byteLength)
    new Uint8Array(copy).set(new Uint8Array(value))
    return copy
  }
  if (ArrayBuffer.isView(value)) {
    const buffer = cloneValue(value.buffer, seen) as ArrayBufferLike
    const copy = value instanceof DataView
      ? new DataView(buffer, value.byteOffset, value.byteLength)
      : new (value as CloneableTypedArray).constructor(buffer, value.byteOffset, (value as CloneableTypedArray).length)
    seen.set(value, copy)
    return copy
  }
  if (value instanceof Map) {
    const copy = new Map<unknown, unknown>()
    seen.set(value, copy)
    for (const [key, entry] of value) copy.set(cloneValue(key, seen), cloneValue(entry, seen))
    return copy
  }
  if (value instanceof Set) {
    const copy = new Set<unknown>()
    seen.set(value, copy)
    for (const entry of value) copy.add(cloneValue(entry, seen))
    return copy
  }
  if (value instanceof Error) {
    const copy = new Error(value.message)
    copy.name = value.name
    if (value.stack !== undefined) copy.stack = value.stack
    seen.set(value, copy)
    if ('cause' in value) {
      Object.defineProperty(copy, 'cause', {
        value: cloneValue(Reflect.get(value, 'cause'), seen), writable: true, configurable: true,
      })
    }
    for (const key of Object.keys(value)) cloneDataProperty(copy, key, cloneValue(Reflect.get(value, key), seen))
    return copy
  }
  if (Array.isArray(value)) {
    const copy = new Array<unknown>(value.length)
    seen.set(value, copy)
    for (const key of Object.keys(value)) cloneDataProperty(copy, key, cloneValue(Reflect.get(value, key), seen))
    return copy
  }
  const copy: Record<string, unknown> = {}
  seen.set(value, copy)
  for (const key of Object.keys(value)) cloneDataProperty(copy, key, cloneValue(Reflect.get(value, key), seen))
  return copy
}

/**
 * Clone a structured-clone-compatible value on Node versions without global `structuredClone`.
 * Uses an explicit recursive clone because Electron 22's V8 serializers can fault during isolate teardown
 * after serializing larger configuration objects.
 * @param value - Value to clone.
 * @returns A deep clone of the supplied value.
 */
export function structuredClone<T>(value: T): T {
  return cloneValue(value, new Map()) as T
}

/**
 * Create a promise together with its resolve and reject callbacks.
 * @returns The promise and its settlement callbacks.
 */
export function withResolvers<T>(): PromiseWithResolvers<T> {
  let resolve!: PromiseWithResolvers<T>['resolve']
  let reject!: PromiseWithResolvers<T>['reject']
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/**
 * Register an abort listener and return a disposable that removes it, matching Node 18's
 * `events.addAbortListener`.
 * @param signal - Signal whose abort event invokes the listener.
 * @param listener - Callback invoked with the abort event.
 * @returns Disposable handle that removes the listener.
 */
export function addAbortListener(signal: AbortSignal, listener: (event: Event) => void): Disposable {
  let remove = (): void => {}
  if (signal.aborted) {
    queueMicrotask(() => { listener(new Event('abort')) })
  } else {
    signal.addEventListener('abort', listener, { once: true })
    remove = () => { signal.removeEventListener('abort', listener) }
  }
  return {
    [Symbol.dispose](): void {
      remove()
    },
  }
}

/**
 * Return a promise that settles after the signal aborts, matching Node 18's `util.aborted`.
 * @param signal - Signal whose abort event settles the promise.
 * @param resource - Event-target resource accepted for call-site compatibility.
 * @returns Promise fulfilled once the signal has aborted.
 */
export function aborted(signal: AbortSignal, resource: object): Promise<unknown> {
  void resource
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => { signal.addEventListener('abort', resolve, { once: true }) })
}

/**
 * Report whether a byte sequence is valid UTF-8, matching Node 18's `buffer.isUtf8`.
 * @param input - Bytes to validate.
 * @returns True when the bytes decode as UTF-8 without error.
 */
export function isUtf8(input: ArrayBufferView | ArrayBuffer): boolean {
  const bufferModule = requireBuiltin('node:buffer') as {
    isUtf8?: (value: ArrayBufferView | ArrayBuffer) => boolean
  }
  if (typeof bufferModule.isUtf8 === 'function') return bufferModule.isUtf8(input)
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(input)
    return true
  } catch (_error) {
    // A decoding error reports invalid UTF-8.
    return false
  }
}

const SYSTEM_ERROR_MESSAGES: Record<string, string> = {
  E2BIG: 'argument list too long',
  EACCES: 'permission denied',
  EAGAIN: 'resource temporarily unavailable',
  EBADF: 'bad file descriptor',
  EBUSY: 'resource busy or locked',
  ECHILD: 'no child processes',
  EEXIST: 'file already exists',
  EFAULT: 'bad address',
  EINTR: 'interrupted system call',
  EINVAL: 'invalid argument',
  EIO: 'i/o error',
  EISDIR: 'illegal operation on a directory',
  ELOOP: 'too many symbolic links encountered',
  EMFILE: 'too many open files',
  ENAMETOOLONG: 'name too long',
  ENFILE: 'file table overflow',
  ENOENT: 'no such file or directory',
  ENOMEM: 'not enough memory',
  ENOSPC: 'no space left on device',
  ENOSYS: 'function not implemented',
  ENOTDIR: 'not a directory',
  ENOTTY: 'inappropriate ioctl for device',
  EOVERFLOW: 'value too large for defined data type',
  EPERM: 'operation not permitted',
  EPIPE: 'broken pipe',
  EROFS: 'read-only file system',
  ESRCH: 'no such process',
  ETIMEDOUT: 'connection timed out',
  EXDEV: 'cross-device link not permitted',
}

/**
 * Return the system error description for an errno, matching Node 22's `util.getSystemErrorMessage`.
 * @param errno - Negative libuv error code.
 * @returns The platform error description.
 */
export function getSystemErrorMessage(errno: number): string {
  const utility = requireBuiltin('node:util') as {
    getSystemErrorMessage?: (errno: number) => string
    getSystemErrorName?: (errno: number) => string
  }
  if (typeof utility.getSystemErrorMessage === 'function') return utility.getSystemErrorMessage(errno)
  const name = utility.getSystemErrorName?.(errno) ?? `UV_UNKNOWN(${errno})`
  return SYSTEM_ERROR_MESSAGES[name] ?? `unknown error ${errno}`
}

/**
 * Erase TypeScript syntax with the runtime's own stripper, or a pure-JavaScript stripper on Node releases that lack it.
 * @param source - TypeScript source text.
 * @returns JavaScript text with type-only syntax removed.
 */
export function stripTypeScriptTypes(source: string): string {
  const moduleBuiltin = requireBuiltin('node:module') as { stripTypeScriptTypes?: (source: string) => string }
  if (typeof moduleBuiltin.stripTypeScriptTypes === 'function') return moduleBuiltin.stripTypeScriptTypes(source)
  try {
    const sucrase = requireBuiltin('sucrase') as {
      transform: (input: string, options: { transforms: string[]; disableESTransforms: boolean }) => { code: string }
    }
    return sucrase.transform(source, { transforms: ['typescript'], disableESTransforms: true }).code
  } catch (sucraseError) {
    try {
      const esbuild = requireBuiltin('esbuild') as {
        transformSync: (input: string, options: { loader: string; format: string; target: string }) => { code: string }
      }
      return esbuild.transformSync(source, { loader: 'ts', format: 'esm', target: 'node16' }).code
    } catch (esbuildError) {
      throw new Error(
        `TypeScript stripping failed: sucrase: ${String(sucraseError)}; esbuild: ${String(esbuildError)}`,
        { cause: esbuildError },
      )
    }
  }
}

/**
 * Return a signal that aborts when any of the supplied signals aborts.
 * @param signals - Signals to observe.
 * @returns A combined abort signal.
 */
export function anySignal(signals: readonly AbortSignal[]): AbortSignal {
  const aborted = signals.find(signal => signal.aborted)
  if (aborted !== undefined) {
    const controller = new AbortController()
    controller.abort(aborted.reason)
    return controller.signal
  }
  const controller = new AbortController()
  const listeners = signals.map((signal) => {
    const listener = (): void => { controller.abort(signal.reason) }
    signal.addEventListener('abort', listener, { once: true })
    return () => { signal.removeEventListener('abort', listener) }
  })
  controller.signal.addEventListener('abort', () => {
    for (const remove of listeners) remove()
  }, { once: true })
  return controller.signal
}

/**
 * Copy an array and sort the copy.
 * @param values - Values to copy.
 * @param compareFn - Optional comparison function.
 * @returns A sorted copy.
 */
export function toSorted<T>(values: readonly T[], compareFn?: (a: T, b: T) => number): T[] {
  const copy = [...values]
  copy.sort(compareFn)
  return copy
}

/**
 * Group values into a map using a key selector.
 * @param values - Values to group.
 * @param keySelector - Key and index selector.
 * @returns The grouped values.
 */
export function mapGroupBy<K, V>(values: Iterable<V>, keySelector: (value: V, index: number) => K): Map<K, V[]> {
  const groups = new Map<K, V[]>()
  let index = 0
  for (const value of values) {
    const key = keySelector(value, index++)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [value])
    else group.push(value)
  }
  return groups
}

/**
 * Read a Node builtin module by name, returning undefined for builtins absent from this runtime.
 * @param identifier - Builtin module identifier, with or without the `node:` prefix.
 * @returns The builtin module exports, or undefined when unavailable.
 */
export function getBuiltinModule<T = unknown>(identifier: string): T | undefined {
  try {
    return requireBuiltin(identifier) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_UNKNOWN_BUILTIN_MODULE') return undefined
    throw error
  }
}

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replaceAll('\\', '/')
  let source = '^'
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index] as string
    if (char === '*') {
      if (normalized[index + 1] === '*') {
        if (normalized[index + 2] === '/') {
          source += '(?:.*/)?'
          index += 2
        } else {
          source += '.*'
          index += 1
        }
      } else {
        source += '[^/]*'
      }
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/gu, '\\$&')
    }
  }
  return new RegExp(`${source}$`, 'u')
}

function walkMatches(root: string, directory: string, segments: readonly string[], expression: RegExp, output: string[]): void {
  if (segments.length === 0) {
    const candidate = relative(root, directory).split(sep).join('/')
    if (candidate !== '' && expression.test(candidate)) output.push(candidate)
    return
  }
  const [head, ...tail] = segments
  if (head === '**') {
    walkMatches(root, directory, tail, expression, output)
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) walkMatches(root, join(directory, entry.name), segments, expression, output)
    }
    return
  }
  if (head === undefined) return
  if (head.includes('*') || head.includes('?')) {
    const segmentExpression = globToRegExp(head)
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!segmentExpression.test(entry.name)) continue
      const path = join(directory, entry.name)
      if (tail.length === 0) {
        if (statSync(path).isFile()) {
          const candidate = relative(root, path).split(sep).join('/')
          if (expression.test(candidate)) output.push(candidate)
        }
      } else if (entry.isDirectory()) {
        walkMatches(root, path, tail, expression, output)
      }
    }
    return
  }
  const next = join(directory, head)
  try {
    statSync(next)
  } catch {
    return
  }
  walkMatches(root, next, tail, expression, output)
}

/**
 * Find files matching a glob pattern without Node 22's `fs.globSync`.
 * @param pattern - Forward-slash glob pattern.
 * @param options - Optional working directory.
 * @returns Matching paths relative to the working directory.
 */
export function globSync(pattern: string, options: { cwd?: string } = {}): string[] {
  const root = resolve(options.cwd ?? process.cwd())
  const normalized = pattern.replaceAll('\\', '/').replace(/^\.\//u, '')
  const segments = normalized.split('/').filter(Boolean)
  const output: string[] = []
  walkMatches(root, root, segments, globToRegExp(normalized), output)
  return output.sort()
}

/** Pending/fulfilled result of a deferred promise. */
export interface PromiseWithResolvers<T> {
  readonly promise: Promise<T>
  readonly resolve: (value: T | PromiseLike<T>) => void
  readonly reject: (reason?: unknown) => void
}
