/** Install Node 16 / Electron 22 runtime compatibility globals from the shared toolkit. */

import { Blob as NodeBlob } from 'node:buffer'
import { AsyncLocalStorage, AsyncResource } from 'node:async_hooks'
import { webcrypto } from 'node:crypto'
import * as streamWeb from 'node:stream/web'
import { fetch, FormData, Headers, Request, Response } from 'undici'
import { anySignal, getBuiltinModule, mapGroupBy, structuredClone, toSorted, withResolvers } from './helpers.ts'

type GlobalWithCompatibility = typeof globalThis & {
  fetch?: unknown
  Request?: unknown
  Response?: unknown
  Headers?: unknown
  FormData?: unknown
  Blob?: unknown
  structuredClone?: unknown
  crypto?: unknown
  DOMException?: unknown
}

const DOM_EXCEPTION_CODES: Readonly<Record<string, number>> = {
  IndexSizeError: 1,
  HierarchyRequestError: 3,
  WrongDocumentError: 4,
  InvalidCharacterError: 5,
  NoModificationAllowedError: 7,
  NotFoundError: 8,
  NotSupportedError: 9,
  InUseAttributeError: 10,
  InvalidStateError: 11,
  SyntaxError: 12,
  InvalidModificationError: 13,
  NamespaceError: 14,
  InvalidAccessError: 15,
  TypeMismatchError: 17,
  SecurityError: 18,
  NetworkError: 19,
  AbortError: 20,
  URLMismatchError: 21,
  QuotaExceededError: 22,
  TimeoutError: 23,
  InvalidNodeTypeError: 24,
  DataCloneError: 25,
}

class DOMExceptionPolyfill extends Error {
  readonly code: number

  constructor(message = '', name = 'Error') {
    super(message)
    this.name = name
    this.code = DOM_EXCEPTION_CODES[name] ?? 0
  }
}

function defineMissing(target: object, key: string, value: unknown): void {
  if (typeof Object.getOwnPropertyDescriptor(target, key)?.value === 'function') return
  Object.defineProperty(target, key, { configurable: true, writable: true, value })
}

function installUrlCompatibility(): void {
  defineMissing(URL, 'canParse', function canParse(input: string | URL, base?: string | URL): boolean {
    try {
      new URL(input, base)
      return true
    } catch (_error) {
      // An invalid URL reports false instead of throwing.
      return false
    }
  })
  defineMissing(URL, 'parse', function parse(input: string | URL, base?: string | URL): URL | null {
    try {
      return new URL(input, base)
    } catch (_error) {
      // An invalid URL returns null instead of throwing.
      return null
    }
  })
}

function installWebStreamsCompatibility(globals: GlobalWithCompatibility): void {
  for (const key of [
    'ByteLengthQueuingStrategy', 'CountQueuingStrategy', 'ReadableByteStreamController',
    'ReadableStream', 'ReadableStreamBYOBReader', 'ReadableStreamBYOBRequest',
    'ReadableStreamDefaultController', 'ReadableStreamDefaultReader', 'TextDecoderStream',
    'TextEncoderStream', 'TransformStream', 'TransformStreamDefaultController',
    'WritableStream', 'WritableStreamDefaultController', 'WritableStreamDefaultWriter',
  ] as const) {
    const value = Reflect.get(streamWeb, key)
    if (value !== undefined) defineMissing(globals, key, value)
  }
}

function installCollectionCompatibility(): void {
  defineMissing(Array.prototype, 'toReversed', function toReversedArray(this: readonly unknown[]) {
    return [...this].reverse()
  })
  defineMissing(Array.prototype, 'toSpliced', function toSplicedArray(this: readonly unknown[], start: number, deleteCount?: number, ...items: unknown[]) {
    const copy = [...this]
    if (arguments.length <= 1) copy.splice(start)
    else if (arguments.length === 2) copy.splice(start, deleteCount ?? 0)
    else copy.splice(start, deleteCount ?? 0, ...items)
    return copy
  })
  defineMissing(Array.prototype, 'with', function withArray(this: readonly unknown[], index: number, value: unknown) {
    const length = this.length
    const relative = Math.trunc(Number(index)) || 0
    const resolved = relative < 0 ? length + relative : relative
    if (resolved < 0 || resolved >= length) throw new RangeError('Invalid index')
    const copy = [...this]
    copy[resolved] = value
    return copy
  })
  defineMissing(Array.prototype, 'findLast', function findLastArray(this: readonly unknown[], predicate: (value: unknown, index: number, array: readonly unknown[]) => unknown, thisArg?: unknown) {
    for (let index = this.length - 1; index >= 0; index -= 1) {
      const value = this[index]
      if (predicate.call(thisArg, value, index, this)) return value
    }
    return undefined
  })
  defineMissing(Array.prototype, 'findLastIndex', function findLastIndexArray(this: readonly unknown[], predicate: (value: unknown, index: number, array: readonly unknown[]) => unknown, thisArg?: unknown) {
    for (let index = this.length - 1; index >= 0; index -= 1) {
      if (predicate.call(thisArg, this[index], index, this)) return index
    }
    return -1
  })
  defineMissing(Object, 'groupBy', function objectGroupBy<T>(items: Iterable<T>, callback: (item: T, index: number) => PropertyKey): Record<PropertyKey, T[]> {
    const result: Record<PropertyKey, T[]> = Object.create(null) as Record<PropertyKey, T[]>
    let index = 0
    for (const item of items) {
      const key = callback(item, index)
      index += 1
      const bucket = result[key] as T[] | undefined
      if (bucket === undefined) Object.defineProperty(result, key, { configurable: true, enumerable: true, writable: true, value: [item] })
      else bucket.push(item)
    }
    return result
  })
  defineMissing(Promise, 'try', function promiseTry<T>(fn: (...args: unknown[]) => T | PromiseLike<T>, ...args: unknown[]): Promise<T> {
    return new Promise<T>((resolve) => { resolve(fn(...args)) })
  })
  defineMissing(String.prototype, 'isWellFormed', function isWellFormedString(this: string): boolean {
    const input = String(this)
    for (let index = 0; index < input.length; index += 1) {
      const code = input.charCodeAt(index)
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = input.charCodeAt(index + 1)
        if (!(next >= 0xdc00 && next <= 0xdfff)) return false
        index += 1
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return false
      }
    }
    return true
  })
  defineMissing(String.prototype, 'toWellFormed', function toWellFormedString(this: string): string {
    const input = String(this)
    let output = ''
    for (let index = 0; index < input.length; index += 1) {
      const code = input.charCodeAt(index)
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = input.charCodeAt(index + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          output += input.slice(index, index + 2)
          index += 1
        } else {
          output += '\ufffd'
        }
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        output += '\ufffd'
      } else {
        output += input.charAt(index)
      }
    }
    return output
  })
  defineMissing(Set.prototype, 'union', function unionSet<T>(this: Set<T>, other: Iterable<T>): Set<T> {
    const result = new Set<T>(this)
    for (const value of other) result.add(value)
    return result
  })
  defineMissing(Set.prototype, 'intersection', function intersectionSet<T>(this: Set<T>, other: Iterable<T>): Set<T> {
    const source = new Set(other)
    const result = new Set<T>()
    for (const value of this) if (source.has(value)) result.add(value)
    return result
  })
  defineMissing(Set.prototype, 'difference', function differenceSet<T>(this: Set<T>, other: Iterable<T>): Set<T> {
    const excluded = new Set(other)
    const result = new Set<T>()
    for (const value of this) if (!excluded.has(value)) result.add(value)
    return result
  })
  defineMissing(Set.prototype, 'symmetricDifference', function symmetricDifferenceSet<T>(this: Set<T>, other: Iterable<T>): Set<T> {
    const otherSet = new Set(other)
    const result = new Set<T>()
    for (const value of this) if (!otherSet.has(value)) result.add(value)
    for (const value of otherSet) if (!this.has(value)) result.add(value)
    return result
  })
  defineMissing(Set.prototype, 'isSubsetOf', function isSubsetOfSet<T>(this: Set<T>, other: Iterable<T>): boolean {
    const target = new Set(other)
    for (const value of this) if (!target.has(value)) return false
    return true
  })
  defineMissing(Set.prototype, 'isSupersetOf', function isSupersetOfSet<T>(this: Set<T>, other: Iterable<T>): boolean {
    for (const value of other) if (!this.has(value)) return false
    return true
  })
  defineMissing(Set.prototype, 'isDisjointFrom', function isDisjointFromSet<T>(this: Set<T>, other: Iterable<T>): boolean {
    for (const value of other) if (this.has(value)) return false
    return true
  })
  const bytesToBase64 = (bytes: Uint8Array): string => {
    let binary = ''
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
    }
    return Buffer.from(binary, 'binary').toString('base64')
  }
  const base64ToBytes = (text: string): Uint8Array => new Uint8Array(Buffer.from(String(text), 'base64'))
  const bytesToHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
  const hexToBytes = (text: string): Uint8Array => {
    const value = String(text)
    if (value.length % 2 !== 0) throw new SyntaxError('Invalid hex string length')
    const bytes = new Uint8Array(value.length / 2)
    for (let index = 0; index < bytes.length; index += 1) {
      const pair = value.slice(index * 2, index * 2 + 2)
      if (!/^[0-9a-fA-F]{2}$/u.test(pair)) throw new SyntaxError('Invalid hex string')
      bytes[index] = Number.parseInt(pair, 16)
    }
    return bytes
  }
  defineMissing(Uint8Array, 'fromBase64', base64ToBytes)
  defineMissing(Uint8Array.prototype, 'toBase64', function toBase64(this: Uint8Array): string { return bytesToBase64(this) })
  defineMissing(Uint8Array, 'fromHex', hexToBytes)
  defineMissing(Uint8Array.prototype, 'toHex', function toHex(this: Uint8Array): string { return bytesToHex(this) })
}

function installAsyncLocalStorageCompatibility(): void {
  if (Object.hasOwn(AsyncLocalStorage, 'bind')) return
  Object.defineProperty(AsyncLocalStorage, 'bind', {
    configurable: true,
    writable: true,
    value: <Func extends (this: unknown, ...args: never[]) => unknown>(fn: Func): Func =>
      Reflect.apply(AsyncResource.bind, AsyncResource, [fn]) as Func,
  })
}

/**
 * Install shared polyfills for APIs missing from Node 16 / Electron 22.
 * Existing native implementations always win.
 */
export function installRuntimeCompatibility(): void {
  const globals = globalThis as GlobalWithCompatibility
  defineMissing(globals, 'fetch', fetch)
  defineMissing(globals, 'Request', Request)
  defineMissing(globals, 'Response', Response)
  defineMissing(globals, 'Headers', Headers)
  defineMissing(globals, 'FormData', FormData)
  defineMissing(globals, 'Blob', NodeBlob)
  defineMissing(globals, 'structuredClone', structuredClone)
  defineMissing(globals, 'DOMException', DOMExceptionPolyfill)
  if (Object.getOwnPropertyDescriptor(globals, 'crypto')?.value === undefined) {
    Object.defineProperty(globals, 'crypto', { configurable: true, writable: true, value: webcrypto })
  }
  installWebStreamsCompatibility(globals)
  installUrlCompatibility()
  if (Reflect.get(Symbol, 'dispose') === undefined) {
    Object.defineProperty(Symbol, 'dispose', { configurable: true, writable: true, value: Symbol.for('Symbol.dispose') })
  }
  if (Reflect.get(Symbol, 'asyncDispose') === undefined) {
    Object.defineProperty(Symbol, 'asyncDispose', { configurable: true, writable: true, value: Symbol.for('Symbol.asyncDispose') })
  }
  defineMissing(Promise, 'withResolvers', withResolvers)
  defineMissing(AbortSignal, 'any', anySignal)
  defineMissing(Array.prototype, 'toSorted', function toSortedArray(this: readonly unknown[], compareFn?: (a: unknown, b: unknown) => number) {
    return toSorted(this, compareFn)
  })
  defineMissing(Map, 'groupBy', mapGroupBy)
  defineMissing(process, 'getBuiltinModule', getBuiltinModule)
  installCollectionCompatibility()
  installAsyncLocalStorageCompatibility()
}
