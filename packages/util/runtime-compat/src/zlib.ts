/** Zstandard-capable zlib facade for Node releases before Zstandard support landed in node:zlib. */

import { Transform, type TransformCallback } from 'node:stream'
import { createRequire } from 'node:module'
import type * as NodeZlib from 'node:zlib'

/** Zstandard transform stream surface used by zlib callers, including the explicit close hook. */
export type ZstdStream = Transform & {
  /** Release native resources held by the stream. */
  close(callback?: () => void): void
}

interface ZlibWithZstd {
  readonly constants: typeof NodeZlib.constants
  readonly zstdCompress?: (input: Buffer | string, options: ZstdOptions, callback: (error: Error | null, result?: Buffer) => void) => void
  readonly zstdDecompress?: (input: Buffer | ArrayBufferView, options: ZstdOptions, callback: (error: Error | null, result?: Buffer) => void) => void
  readonly zstdCompressSync?: (input: Buffer | string, options?: ZstdOptions) => Buffer
  readonly zstdDecompressSync?: (input: Buffer | ArrayBufferView, options?: ZstdOptions) => Buffer
  readonly createZstdCompress?: (options?: ZstdOptions) => ZstdStream
  readonly createZstdDecompress?: (options?: ZstdOptions) => ZstdStream
}

/** Options accepted by Zstandard compression and decompression calls. */
export interface ZstdOptions {
  /** Dictionary parameters keyed by Zstandard parameter identifiers. */
  params?: Record<number, number>
  /** Flush mode used while decoding incomplete input. */
  finishFlush?: number
  /** Chunk size for streaming compression or decompression. */
  chunkSize?: number
  /** Upper bound applied when decompressing. */
  maxOutputLength?: number
}

const requireBuiltin = createRequire(import.meta.url)
const zlib = requireBuiltin('node:zlib') as ZlibWithZstd

/** Whether this runtime provides native Zstandard compression and decompression. */
export const zstdAvailable: boolean = typeof zlib.zstdCompress === 'function'
  && typeof zlib.zstdDecompress === 'function'
  && typeof zlib.createZstdCompress === 'function'
  && typeof zlib.createZstdDecompress === 'function'

/** Node's zlib constants, including Zstandard identifiers when the runtime provides them. */
export const constants: typeof NodeZlib.constants = zlib.constants

function unsupported(name: string): never {
  throw new Error(`node:zlib.${name} is unavailable on Node ${process.versions.node}; Zstandard support requires Node 22.15 or newer`)
}

function unsupportedStream(name: string, _options?: ZstdOptions): ZstdStream {
  class UnsupportedZstdStream extends Transform {
    close(callback?: () => void): void {
      callback?.()
    }

    override _transform(_chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
      callback(new Error(`node:zlib.${name} is unavailable on Node ${process.versions.node}; Zstandard support requires Node 22.15 or newer`))
    }
  }
  return new UnsupportedZstdStream()
}

/**
 * Compress one buffer into a complete Zstandard frame.
 * @param input - Bytes or string to compress.
 * @param options - Optional Zstandard parameters.
 * @returns The compressed frame.
 */
export function zstdCompressAsync(input: Buffer | string, options: ZstdOptions = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (typeof zlib.zstdCompress !== 'function') {
      try {
        unsupported('zstdCompress')
      } catch (error) {
        reject(error)
      }
      return
    }
    zlib.zstdCompress(input, options, (error, result) => {
      if (error !== null) reject(error)
      else resolve(result ?? Buffer.alloc(0))
    })
  })
}

/**
 * Decompress one complete Zstandard frame.
 * @param input - Compressed frame bytes.
 * @param options - Optional decompression parameters.
 * @returns The plaintext bytes.
 */
export function zstdDecompressAsync(input: Buffer | ArrayBufferView, options: ZstdOptions = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (typeof zlib.zstdDecompress !== 'function') {
      try {
        unsupported('zstdDecompress')
      } catch (error) {
        reject(error)
      }
      return
    }
    zlib.zstdDecompress(input, options, (error, result) => {
      if (error !== null) reject(error)
      else resolve(result ?? Buffer.alloc(0))
    })
  })
}

/**
 * Synchronously compress one buffer into a Zstandard frame.
 * @param input - Bytes or string to compress.
 * @param options - Optional Zstandard parameters.
 * @returns The compressed frame.
 */
export function zstdCompressSync(input: Buffer | string, options?: ZstdOptions): Buffer {
  const native = zlib.zstdCompressSync
  if (typeof native !== 'function') unsupported('zstdCompressSync')
  return native(input, options)
}

/**
 * Synchronously decompress one Zstandard frame.
 * @param input - Compressed frame bytes.
 * @param options - Optional decompression parameters.
 * @returns The plaintext bytes.
 */
export function zstdDecompressSync(input: Buffer | ArrayBufferView, options?: ZstdOptions): Buffer {
  const native = zlib.zstdDecompressSync
  if (typeof native !== 'function') unsupported('zstdDecompressSync')
  return native(input, options)
}

/**
 * Create a streaming Zstandard compressor.
 * @param options - Optional Zstandard parameters.
 * @returns A transform stream receiving plaintext and emitting compressed bytes.
 */
export function createZstdCompress(options?: ZstdOptions): ZstdStream {
  const native = zlib.createZstdCompress
  if (typeof native !== 'function') return unsupportedStream('createZstdCompress', options)
  return native(options)
}

/**
 * Create a streaming Zstandard decompressor.
 * @param options - Optional decompression parameters.
 * @returns A transform stream receiving compressed bytes and emitting plaintext.
 */
export function createZstdDecompress(options?: ZstdOptions): ZstdStream {
  const native = zlib.createZstdDecompress
  if (typeof native !== 'function') return unsupportedStream('createZstdDecompress', options)
  return native(options)
}
