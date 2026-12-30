import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { probeFallbackImage, validateFallbackImage } from '../src/fallback-image.ts'

describe('pure-JavaScript image fallback', () => {
  it.each([
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
    ['webp', 'image/webp'],
    ['gif', 'image/gif'],
  ] as const)('detects and validates %s without the native binding', async (format, mediaType) => {
    const data = new Uint8Array(await sharp({ create: { width: 11, height: 7, channels: 3, background: '#223344' } }).toFormat(format).toBuffer())
    const detected = probeFallbackImage(data)
    expect(detected).toMatchObject({ mediaType, width: 11, height: 7, animated: false, carriesMetadata: false, depth: 'uchar' })
    expect(() => { validateFallbackImage(data, mediaType) }).not.toThrow()
  })

  it('rejects a PNG whose chunk CRC or decoded length is invalid', async () => {
    const image = sharp({ create: { width: 8, height: 6, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 1 } } })
    const data = new Uint8Array(await image.png().toBuffer())
    const corrupted = data.slice()
    corrupted[29] = (corrupted[29] ?? 0) ^ 0xff
    expect(() => { validateFallbackImage(corrupted, 'image/png') }).toThrow()
  })

  it('rejects unsupported bytes', () => {
    expect(() => probeFallbackImage(Uint8Array.of(1, 2, 3))).toThrow()
  })
})
