/** Pure-JavaScript image header inspection and validation used when the native sharp module cannot load. */

import { inflateSync } from 'node:zlib'
import { AttachmentError } from '@deepseek-ai/dsh-attachment'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { DetectedImage } from './image.ts'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

/** Static CRC table for PNG chunk validation. */
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index++) {
    let value = index
    for (let bit = 0; bit < 8; bit++) value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    table[index] = value >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff
  for (let index = start; index < end; index++) {
    crc = (CRC_TABLE[(crc ^ (bytes[index] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function byteAt(bytes: Uint8Array, index: number): number {
  const value = bytes[index]
  if (value === undefined) malformed('image data is truncated')
  return value
}

function viewOf(data: Uint8Array): Buffer {
  return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
}

function malformed(message: string): never {
  throw new AttachmentError(`Unsupported or malformed image data: ${message}`, 'INVALID_IMAGE')
}

function ascii(bytes: Buffer, start: number, length: number): string {
  return bytes.subarray(start, start + length).toString('latin1')
}

function orientationFromTiff(bytes: Buffer, start: number, length: number): number | undefined {
  if (length < 8) return undefined
  const order = ascii(bytes, start, 2)
  const little = order === 'II'
  if (!little && order !== 'MM') return undefined
  const u16 = (offset: number): number => little
    ? bytes.readUInt16LE(offset)
    : bytes.readUInt16BE(offset)
  const u32 = (offset: number): number => little
    ? bytes.readUInt32LE(offset)
    : bytes.readUInt32BE(offset)
  if (u16(start + 2) !== 42) return undefined
  const ifd = u32(start + 4)
  if (ifd < 8 || ifd + 2 > length) return undefined
  const entries = u16(start + ifd)
  for (let index = 0; index < entries; index++) {
    const entry = start + ifd + 2 + index * 12
    if (entry + 12 > start + length) break
    if (u16(entry) !== 0x0112) continue
    const kind = u16(entry + 2)
    const count = u32(entry + 4)
    if (kind !== 3 || count < 1) return undefined
    const value = u16(entry + 8)
    return value >= 1 && value <= 8 ? value : undefined
  }
  return undefined
}

function orient(width: number, height: number, orientation: number | undefined): { width: number; height: number } {
  return orientation !== undefined && orientation >= 5 ? { width: height, height: width } : { width, height }
}

interface PngHeader {
  width: number
  height: number
  bitDepth: number
  colorType: number
  interlace: number
  hasAlpha: boolean
  hasPalette: boolean
  carriesMetadata: boolean
  animated: boolean
  orientation: number | undefined
  chunks: { type: string; start: number; length: number; dataStart: number }[]
  end: number
}

function parsePng(bytes: Buffer, checkCrc: boolean): PngHeader {
  if (bytes.length < 8) malformed('PNG is truncated')
  for (let index = 0; index < PNG_SIGNATURE.length; index++) {
    if (bytes[index] !== PNG_SIGNATURE[index]) malformed('not a PNG signature')
  }
  const chunks: PngHeader['chunks'] = []
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = -1
  let interlace = -1
  let hasPalette = false
  let paletteEntries = 0
  let hasTransparency = false
  let hasIdat = false
  let sawIend = false
  let carriesMetadata = false
  let animated = false
  let orientation: number | undefined
  let position = 8
  while (position + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(position)
    const type = ascii(bytes, position + 4, 4)
    const dataStart = position + 8
    const next = dataStart + length + 4
    if (next > bytes.length) malformed('PNG chunk exceeds the input')
    if (checkCrc) {
      const expected = bytes.readUInt32BE(dataStart + length)
      if (crc32(bytes, position + 4, dataStart + length) !== expected) malformed(`PNG ${type} chunk CRC mismatch`)
    }
    if (chunks.length === 0) {
      if (type !== 'IHDR' || length !== 13) malformed('PNG must start with a 13-byte IHDR')
      width = bytes.readUInt32BE(dataStart)
      height = bytes.readUInt32BE(dataStart + 4)
      bitDepth = byteAt(bytes, dataStart + 8)
      colorType = byteAt(bytes, dataStart + 9)
      const compression = byteAt(bytes, dataStart + 10)
      const filter = byteAt(bytes, dataStart + 11)
      interlace = byteAt(bytes, dataStart + 12)
      if (width === 0 || height === 0) malformed('PNG has zero dimensions')
      if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) malformed('PNG has invalid header fields')
      const validDepth = colorType === 0
        ? [1, 2, 4, 8, 16]
        : colorType === 3
          ? [1, 2, 4, 8]
          : colorType === 2 || colorType === 4 || colorType === 6
            ? [8, 16]
            : []
      if (!validDepth.includes(bitDepth)) malformed('PNG has an invalid colour type or bit depth')
    } else if (type === 'IHDR') {
      malformed('PNG repeats IHDR')
    } else if (type === 'PLTE') {
      hasPalette = true
      paletteEntries = length / 3
      if (length === 0 || length % 3 !== 0 || paletteEntries > 256) malformed('PNG has an invalid palette')
    } else if (type === 'IDAT') {
      hasIdat = true
    } else if (type === 'IEND') {
      if (length !== 0) malformed('PNG has a non-empty IEND')
      sawIend = true
      chunks.push({ type, start: position, length, dataStart })
      position = next
      break
    } else if (type === 'tRNS') {
      hasTransparency = true
    } else if (type === 'acTL') {
      animated = true
    } else if (type === 'eXIf') {
      carriesMetadata = true
      orientation = orientationFromTiff(bytes, dataStart, length)
    } else if (type === 'iCCP' || type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      carriesMetadata = true
    }
    chunks.push({ type, start: position, length, dataStart })
    position = next
  }
  if (width === 0 || height === 0) malformed('PNG has no IHDR')
  if (!hasIdat) malformed('PNG has no image data')
  if (!sawIend) malformed('PNG has no IEND')
  if (colorType === 3 && !hasPalette) malformed('palette PNG has no PLTE')
  const axis = orient(width, height, orientation)
  return {
    width: axis.width,
    height: axis.height,
    bitDepth,
    colorType,
    interlace,
    hasAlpha: colorType === 4 || colorType === 6 || hasTransparency,
    hasPalette,
    carriesMetadata,
    animated,
    orientation,
    chunks,
    end: position,
  }
}

function probePng(bytes: Buffer): DetectedImage {
  const header = parsePng(bytes, false)
  return {
    mediaType: 'image/png',
    width: header.width,
    height: header.height,
    animated: header.animated,
    carriesMetadata: header.carriesMetadata,
    depth: header.bitDepth === 16 ? 'ushort' : 'uchar',
    space: header.colorType === 0 || header.colorType === 4 ? 'b-w' : 'srgb',
    hasAlpha: header.hasAlpha,
  }
}

const PNG_CHANNELS: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

function pngPasses(width: number, height: number, interlace: number): { width: number; height: number }[] {
  if (interlace === 0) return [{ width, height }]
  const starts: readonly [number, number, number, number][] = [
    [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
  ]
  return starts.map(([x, y, dx, dy]) => ({
    width: Math.max(0, Math.ceil((width - x) / dx)),
    height: Math.max(0, Math.ceil((height - y) / dy)),
  }))
}

function validatePng(bytes: Buffer): void {
  const header = parsePng(bytes, true)
  const channels = PNG_CHANNELS[header.colorType]
  if (channels === undefined) malformed('PNG colour type is unsupported')
  const bitsPerPixel = channels * header.bitDepth
  const passes = pngPasses(header.width, header.height, header.interlace)
  let expected = 0
  for (const pass of passes) {
    if (pass.width === 0 || pass.height === 0) continue
    expected += pass.height * (1 + Math.ceil((pass.width * bitsPerPixel) / 8))
  }
  const parts: Buffer[] = []
  for (const chunk of header.chunks) {
    if (chunk.type === 'IDAT') parts.push(bytes.subarray(chunk.dataStart, chunk.dataStart + chunk.length))
  }
  let raw: Buffer
  try {
    raw = inflateSync(Buffer.concat(parts), { maxOutputLength: expected + 1 })
  } catch (error) {
    malformed(`PNG image data does not inflate (${error instanceof Error ? error.message : String(error)})`)
  }
  if (raw.length !== expected) malformed('PNG image data has an unexpected decoded length')
  let offset = 0
  for (const pass of passes) {
    if (pass.width === 0 || pass.height === 0) continue
    const rowBytes = Math.ceil((pass.width * bitsPerPixel) / 8)
    for (let row = 0; row < pass.height; row++) {
      const filter = byteAt(raw, offset)
      if (filter > 4) malformed('PNG row uses an invalid filter type')
      offset += 1 + rowBytes
    }
  }
}

function probeJpeg(bytes: Buffer, validate: boolean): DetectedImage {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) malformed('not a JPEG signature')
  let position = 2
  let width = 0
  let height = 0
  let orientation: number | undefined
  let carriesMetadata = false
  let sawSof = false
  let sawSos = false
  let sawEoi = false
  while (position + 1 < bytes.length) {
    if (bytes[position] !== 0xff) {
      if (!sawSos) malformed('JPEG marker is out of place')
      position++
      continue
    }
    while (position < bytes.length && bytes[position] === 0xff) position++
    if (position >= bytes.length) malformed('JPEG is truncated')
    const marker = byteAt(bytes, position)
    position++
    if (marker === 0xd9) {
      sawEoi = true
      break
    }
    if (marker === 0x00 || marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (position + 2 > bytes.length) malformed('JPEG segment is truncated')
    const length = bytes.readUInt16BE(position)
    if (length < 2 || position + length > bytes.length) malformed('JPEG segment length is invalid')
    const dataStart = position + 2
    const dataLength = length - 2
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
      || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      if (dataLength < 6) malformed('JPEG frame header is too short')
      const precision = byteAt(bytes, dataStart)
      height = bytes.readUInt16BE(dataStart + 1)
      width = bytes.readUInt16BE(dataStart + 3)
      const components = byteAt(bytes, dataStart + 5)
      if (precision === 0 || width === 0 || height === 0 || components === 0) malformed('JPEG frame header is invalid')
      if (dataLength < 6 + components * 3) malformed('JPEG frame header is truncated')
      sawSof = true
    } else if (marker === 0xe1) {
      if (dataLength >= 6 && bytes.subarray(dataStart, dataStart + 6).toString('latin1') === 'Exif\0\0') {
        carriesMetadata = true
        orientation = orientationFromTiff(bytes, dataStart + 6, dataLength - 6)
      } else if (dataLength >= 29 && ascii(bytes, dataStart, 29).startsWith('http://ns.adobe.com/xap/1.0/')) {
        carriesMetadata = true
      }
    } else if (marker === 0xe2) {
      if (dataLength >= 14 && ascii(bytes, dataStart, 12) === 'ICC_PROFILE\0') carriesMetadata = true
    } else if (marker === 0xed && dataLength >= 14 && ascii(bytes, dataStart, 14).startsWith('Photoshop 3.0')) {
      carriesMetadata = true
    } else if (marker === 0xfe) {
      carriesMetadata = true
    } else if (marker === 0xda) {
      sawSos = true
    }
    position += length
  }
  if (!sawSof || width === 0 || height === 0) malformed('JPEG has no frame header')
  if (validate && (!sawSos || !sawEoi)) malformed('JPEG scan is incomplete')
  const axis = orient(width, height, orientation)
  return {
    mediaType: 'image/jpeg',
    width: axis.width,
    height: axis.height,
    animated: false,
    carriesMetadata,
    depth: 'uchar',
    space: 'srgb',
    hasAlpha: false,
  }
}

function skipGifSubblocks(bytes: Buffer, position: number): number {
  while (position < bytes.length) {
    const size = byteAt(bytes, position)
    position++
    if (size === 0) return position
    position += size
    if (position > bytes.length) malformed('GIF sub-block exceeds the input')
  }
  malformed('GIF sub-block is not terminated')
}

function probeGif(bytes: Buffer, validate: boolean): DetectedImage {
  if (bytes.length < 13 || (ascii(bytes, 0, 6) !== 'GIF87a' && ascii(bytes, 0, 6) !== 'GIF89a')) {
    malformed('not a GIF signature')
  }
  const width = bytes.readUInt16LE(6)
  const height = bytes.readUInt16LE(8)
  if (width === 0 || height === 0) malformed('GIF has zero dimensions')
  const packed = byteAt(bytes, 10)
  let position = 13
  if ((packed & 0x80) !== 0) position += 3 * (1 << ((packed & 0x07) + 1))
  if (position > bytes.length) malformed('GIF colour table exceeds the input')
  let images = 0
  let hasAlpha = false
  let sawTrailer = false
  while (position < bytes.length) {
    const introducer = byteAt(bytes, position)
    position++
    if (introducer === 0x3b) {
      sawTrailer = true
      break
    }
    if (introducer === 0x21) {
      if (position >= bytes.length) malformed('GIF extension is truncated')
      const label = byteAt(bytes, position)
      position++
      if (label === 0xf9) {
        if (position + 6 > bytes.length) malformed('GIF graphic control extension is truncated')
        // 1-byte block size, packed flags, 2-byte delay, transparent index, terminator
        if (bytes[position] !== 4 || bytes[position + 5] !== 0) {
          malformed('GIF graphic control extension is invalid')
        }
        if ((byteAt(bytes, position + 1) & 0x01) !== 0) hasAlpha = true
        position += 6
      } else {
        position = skipGifSubblocks(bytes, position)
      }
      continue
    }
    if (introducer === 0x2c) {
      if (position + 9 > bytes.length) malformed('GIF image descriptor is truncated')
      const local = byteAt(bytes, position + 8)
      position += 9
      if ((local & 0x80) !== 0) position += 3 * (1 << ((local & 0x07) + 1))
      if (position >= bytes.length) malformed('GIF image data is truncated')
      position++ // LZW minimum code size
      position = skipGifSubblocks(bytes, position)
      images++
      continue
    }
    malformed('GIF contains an unknown block')
  }
  if (images === 0) malformed('GIF contains no image')
  if (validate && !sawTrailer) malformed('GIF has no trailer')
  return {
    mediaType: 'image/gif',
    width,
    height,
    animated: images > 1,
    carriesMetadata: false,
    depth: 'uchar',
    space: 'srgb',
    hasAlpha,
  }
}

function probeWebp(bytes: Buffer, validate: boolean): DetectedImage {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') {
    malformed('not a WebP container')
  }
  const declared = bytes.readUInt32LE(4) + 8
  if (validate && declared > bytes.length) malformed('WebP RIFF size exceeds the input')
  const limit = Math.min(bytes.length, declared)
  let position = 12
  let width = 0
  let height = 0
  let hasAlpha = false
  let animated = false
  let carriesMetadata = false
  let hasImage = false
  while (position + 8 <= limit) {
    const tag = ascii(bytes, position, 4)
    const size = bytes.readUInt32LE(position + 4)
    const dataStart = position + 8
    if (dataStart + size > limit) malformed(`WebP ${tag} chunk exceeds the input`)
    if (tag === 'VP8X') {
      if (size < 10) malformed('WebP VP8X chunk is too short')
      const flags = byteAt(bytes, dataStart)
      width = 1 + (byteAt(bytes, dataStart + 4) | (byteAt(bytes, dataStart + 5) << 8) | (byteAt(bytes, dataStart + 6) << 16))
      height = 1 + (byteAt(bytes, dataStart + 7) | (byteAt(bytes, dataStart + 8) << 8) | (byteAt(bytes, dataStart + 9) << 16))
      if ((flags & 0x10) !== 0) hasAlpha = true
      if ((flags & 0x02) !== 0) animated = true
      if ((flags & 0x20) !== 0 || (flags & 0x08) !== 0 || (flags & 0x04) !== 0) carriesMetadata = true
    } else if (tag === 'VP8 ') {
      hasImage = true
      if (size < 10) malformed('WebP VP8 chunk is too short')
      if (bytes[dataStart + 3] !== 0x9d || bytes[dataStart + 4] !== 0x01 || bytes[dataStart + 5] !== 0x2a) {
        malformed('WebP VP8 frame header is invalid')
      }
      if (width === 0) width = bytes.readUInt16LE(dataStart + 6) & 0x3fff
      if (height === 0) height = bytes.readUInt16LE(dataStart + 8) & 0x3fff
    } else if (tag === 'VP8L') {
      hasImage = true
      if (size < 5 || bytes[dataStart] !== 0x2f) malformed('WebP VP8L frame header is invalid')
      const bits = bytes.readUInt32LE(dataStart + 1)
      if (width === 0) width = (bits & 0x3fff) + 1
      if (height === 0) height = ((bits >>> 14) & 0x3fff) + 1
      if (((bits >>> 28) & 0x01) !== 0) hasAlpha = true
    } else if (tag === 'ALPH') {
      hasAlpha = true
    } else if (tag === 'ANIM' || tag === 'ANMF') {
      animated = true
      if (tag === 'ANMF') hasImage = true
    } else if (tag === 'EXIF' || tag === 'XMP ' || tag === 'ICCP') {
      carriesMetadata = true
    }
    position = dataStart + size + (size & 1)
  }
  if (position > limit + 1) malformed('WebP chunk padding exceeds the input')
  if (!hasImage || width === 0 || height === 0) malformed('WebP has no image frame')
  return {
    mediaType: 'image/webp',
    width,
    height,
    animated,
    carriesMetadata,
    depth: 'uchar',
    space: 'srgb',
    hasAlpha,
  }
}

/**
 * Detect an image format and its intrinsic metadata without loading sharp.
 * @param data - complete encoded image bytes.
 * @returns verified header fields for a supported raster format.
 */
export function probeFallbackImage(data: Uint8Array): DetectedImage {
  const bytes = viewOf(data)
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return probePng(bytes)
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return probeJpeg(bytes, false)
  if (bytes.length >= 6 && (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a')) return probeGif(bytes, false)
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return probeWebp(bytes, false)
  malformed('the bytes are not a supported raster format')
}

/**
 * Validate that fallback-probed bytes decode as a complete image.
 * @param data - complete encoded image bytes.
 * @param mediaType - media type reported by fallback probing.
 */
export function validateFallbackImage(data: Uint8Array, mediaType: ImageMediaType): void {
  const bytes = viewOf(data)
  switch (mediaType) {
    case 'image/png':
      validatePng(bytes)
      return
    case 'image/jpeg':
      probeJpeg(bytes, true)
      return
    case 'image/gif':
      probeGif(bytes, true)
      return
    case 'image/webp':
      probeWebp(bytes, true)
      return
  }
}
