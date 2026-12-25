// @vitest-environment jsdom
/** Fallback placement for browsers without CSS anchor positioning (e.g. Chrome 109 on Windows 7). */
import { afterEach, describe, expect, it } from 'vitest'
import { computeAnchorPosition, supportsAnchorPositioning } from '../src/client/anchor-fallback.ts'

afterEach(() => {
  Reflect.deleteProperty(globalThis, '__DSH_FORCE_ANCHOR_FALLBACK__')
  document.documentElement.style.removeProperty('width')
  document.documentElement.style.removeProperty('height')
})

const anchor = { left: 200, top: 100, right: 300, bottom: 130, width: 100, height: 30 }
const viewport = { width: 1000, height: 700 }

function setViewport(): void {
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: viewport.width })
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: viewport.height })
}

describe('CSS anchor positioning fallback', () => {
  it('reports native support unless a test forces the fallback', () => {
    document.documentElement.style.width = '1000px'
    expect(supportsAnchorPositioning()).toBe(true)
    ;(globalThis as { __DSH_FORCE_ANCHOR_FALLBACK__?: boolean }).__DSH_FORCE_ANCHOR_FALLBACK__ = true
    expect(supportsAnchorPositioning()).toBe(false)
  })

  it('places below the anchor and flips above when the viewport bottom is too close', () => {
    setViewport()
    expect(computeAnchorPosition(anchor, { width: 120, height: 80 }, { placements: ['below-start', 'above-start'] }))
      .toMatchObject({ left: 200, top: 134 })
    const low = { ...anchor, top: 640, bottom: 670, left: 200, right: 300 }
    expect(computeAnchorPosition(low, { width: 120, height: 80 }, { placements: ['below-start', 'above-start'] }))
      .toMatchObject({ left: 200, top: 556 })
  })

  it('aligns to the anchor end edge and clamps into the viewport margins', () => {
    setViewport()
    expect(computeAnchorPosition(anchor, { width: 160, height: 80 }, { placements: ['above-end'] }))
      .toMatchObject({ left: 140, top: 16 })
    const edge = { left: 950, top: 300, right: 980, bottom: 330, width: 30, height: 30 }
    expect(computeAnchorPosition(edge, { width: 200, height: 80 }, { placements: ['below-start'] }))
      .toMatchObject({ left: 788, top: 334 })
  })

  it('keeps a start-aligned vertical menu left aligned when the anchor sits inside the left margin', () => {
    setViewport()
    const sidebarMore = { left: 8, top: 190, right: 252, bottom: 222, width: 244, height: 32 }
    expect(computeAnchorPosition(sidebarMore, { width: 150, height: 70 }, {
      placements: ['below-start', 'below-end', 'above-start', 'above-end'],
    })).toMatchObject({ left: 12, top: 226 })
    // Horizontal-side placements still flip sides instead of clamping over the anchor.
    const rightEdge = { left: 900, top: 200, right: 960, bottom: 232, width: 60, height: 32 }
    expect(computeAnchorPosition(rightEdge, { width: 150, height: 70 }, {
      placements: ['right-start', 'left-start'],
    })).toMatchObject({ left: 746, top: 200 })
  })

  it('matches the anchor width when requested and caps height to the remaining viewport', () => {
    setViewport()
    const tall = { left: 100, top: 500, right: 400, bottom: 530, width: 300, height: 30 }
    const placed = computeAnchorPosition(tall, { width: 120, height: 800 }, {
      placements: ['below-start'], matchAnchorWidth: true,
    })
    expect(placed).toMatchObject({ left: 100, top: 12, minWidth: 300, maxHeight: 676 })
  })
})
