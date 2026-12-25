/**
 * JavaScript placement fallback for popups whose stylesheet uses CSS anchor
 * positioning. Chromium before 125 (including the final Windows 7 release,
 * Chrome 109) drops those declarations, so a fixed popup would render at the
 * viewport origin. Callers that already own the anchor and popup refs opt in;
 * supporting browsers keep their stylesheet placement untouched.
 */
import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'
import { overlayTopMargin } from './overlay-top-margin.ts'

/** One candidate placement of a popup against its anchor box. */
export type AnchorPlacement =
  | 'below-start' | 'below-end' | 'below-center'
  | 'above-start' | 'above-end' | 'above-center'
  | 'right-start' | 'right-end' | 'right-center'
  | 'left-start' | 'left-end' | 'left-center'

/** Anchor box in viewport coordinates. */
export interface AnchorBox {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

/** Popup border-box size in CSS pixels. */
export interface PopupSize {
  readonly width: number
  readonly height: number
}

/** Placement inputs shared by the measuring helper and the hook. */
export interface AnchorPositionOptions {
  /** Placements tried in order; the last one is clamped inside the viewport. */
  readonly placements: readonly AnchorPlacement[]
  /** Gap between anchor and popup edges in px (default 4). */
  readonly gap?: number | undefined
  /** Viewport margin kept around the popup in px (default 12). */
  readonly margin?: number | undefined
  /** Keep the popup at least as wide as its anchor, bounded by the viewport margins. */
  readonly matchAnchorWidth?: boolean | undefined
}

/** Resolved viewport coordinates for one popup. */
export interface AnchorPosition {
  readonly left: number
  readonly top: number
  /** Minimum width applied when the popup matches its anchor's width. */
  readonly minWidth?: number | undefined
  /** Available height when the popup is taller than the placement area. */
  readonly maxHeight?: number | undefined
}

/** Hook inputs: an open popup, its anchor, and the placements to try. */
export interface AnchoredPopupOptions extends AnchorPositionOptions {
  /** Whether the popup is mounted and visible. */
  readonly open: boolean
  /** The trigger element whose box anchors the popup. */
  readonly anchorRef: RefObject<HTMLElement | null>
  /** The fixed-positioned popup element. */
  readonly popupRef: RefObject<HTMLElement | null>
  /** False while the popup element is not yet rendered for this opening (default true). */
  readonly ready?: boolean | undefined
}

/**
 * Whether the browser can position elements with CSS anchor positioning.
 * @returns true when `anchor-name` is supported natively and no test override forces the fallback.
 */
export function supportsAnchorPositioning(): boolean {
  const forced = (globalThis as { __DSH_FORCE_ANCHOR_FALLBACK__?: unknown }).__DSH_FORCE_ANCHOR_FALLBACK__
  return forced !== true && typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    && CSS.supports('anchor-name: --dsh-probe')
}

/** Resolve one placement's unclamped coordinates. */
function place(placement: AnchorPlacement, anchor: AnchorBox, width: number, height: number, gap: number): { left: number; top: number } {
  switch (placement) {
    case 'below-start': return { left: anchor.left, top: anchor.bottom + gap }
    case 'below-end': return { left: anchor.right - width, top: anchor.bottom + gap }
    case 'below-center': return { left: anchor.left + (anchor.width - width) / 2, top: anchor.bottom + gap }
    case 'above-start': return { left: anchor.left, top: anchor.top - gap - height }
    case 'above-end': return { left: anchor.right - width, top: anchor.top - gap - height }
    case 'above-center': return { left: anchor.left + (anchor.width - width) / 2, top: anchor.top - gap - height }
    case 'right-start': return { left: anchor.right + gap, top: anchor.top }
    case 'right-end': return { left: anchor.right + gap, top: anchor.bottom - height }
    case 'right-center': return { left: anchor.right + gap, top: anchor.top + (anchor.height - height) / 2 }
    case 'left-start': return { left: anchor.left - gap - width, top: anchor.top }
    case 'left-end': return { left: anchor.left - gap - width, top: anchor.bottom - height }
    case 'left-center': return { left: anchor.left - gap - width, top: anchor.top + (anchor.height - height) / 2 }
  }
}

/**
 * Pick the first placement that fits the viewport, else clamp the last one.
 * @param anchor - anchor box in viewport coordinates.
 * @param size - popup border-box size.
 * @param options - ordered placements, gap, margin, and width matching.
 * @returns viewport coordinates plus any width or height clamp to apply.
 */
export function computeAnchorPosition(anchor: AnchorBox, size: PopupSize, options: AnchorPositionOptions): AnchorPosition {
  const gap = options.gap ?? 4
  const margin = options.margin ?? 12
  const topLimit = overlayTopMargin(margin, anchor, gap)
  const root = document.documentElement
  const viewportWidth = root.clientWidth || window.innerWidth
  const viewportHeight = root.clientHeight || window.innerHeight
  const bound = Math.max(0, viewportWidth - margin * 2)
  const minWidth = options.matchAnchorWidth === true ? Math.min(anchor.width, bound) : undefined
  const width = Math.min(Math.max(size.width, minWidth ?? 0), bound)
  const height = Math.min(size.height, Math.max(0, viewportHeight - topLimit - margin))
  const placements = options.placements.length === 0 ? ['below-start' as const] : options.placements
  const isVertical = (placement: AnchorPlacement): boolean =>
    placement.startsWith('below') || placement.startsWith('above')
  const clampLeft = (left: number): number => Math.max(margin, Math.min(left, viewportWidth - margin - width))
  const fitsHorizontalBounds = (candidate: { left: number; top: number }): boolean => candidate.left >= margin
    && candidate.top >= topLimit && candidate.left + width <= viewportWidth - margin
    && candidate.top + height <= viewportHeight - margin
  let chosen: { left: number; top: number } | undefined
  for (const placement of placements) {
    const placed = place(placement, anchor, width, height, gap)
    if (isVertical(placement)) {
      // Vertical placements clamp horizontally inside the viewport instead of
      // flipping to the opposite alignment for a small margin spill: a start
      // menu anchored near the left edge stays left aligned, matching CSS
      // `left: max(margin, anchor(left))`.
      const candidate = { left: clampLeft(placed.left), top: placed.top }
      if (candidate.top >= topLimit && candidate.top + height <= viewportHeight - margin) {
        chosen = candidate
        break
      }
    } else if (fitsHorizontalBounds(placed)) {
      chosen = placed
      break
    }
  }
  if (chosen === undefined) {
    const last = place(placements[placements.length - 1] ?? 'below-start', anchor, width, height, gap)
    chosen = {
      left: clampLeft(last.left),
      top: Math.max(topLimit, Math.min(last.top, viewportHeight - margin - height)),
    }
  }
  const available = Math.max(0, viewportHeight - margin - chosen.top)
  return {
    left: chosen.left,
    top: chosen.top,
    ...minWidth === undefined ? {} : { minWidth },
    ...size.height > available ? { maxHeight: available } : {},
  }
}

/**
 * Place one fixed popup against its anchor, replacing any stylesheet insets.
 * @param anchor - anchor box in viewport coordinates.
 * @param popup - the mounted popup element.
 * @param options - ordered placements, gap, margin, and width matching.
 */
export function placeAnchoredPopup(anchor: AnchorBox, popup: HTMLElement, options: AnchorPositionOptions): void {
  const style = popup.style
  style.position = 'fixed'
  style.margin = '0'
  style.left = 'auto'
  style.top = 'auto'
  style.right = 'auto'
  style.bottom = 'auto'
  style.minWidth = ''
  style.maxHeight = ''
  const box = popup.getBoundingClientRect()
  const position = computeAnchorPosition(anchor, { width: box.width, height: box.height }, options)
  if (position.minWidth !== undefined) style.minWidth = `${Math.round(position.minWidth)}px`
  if (position.maxHeight !== undefined) style.maxHeight = `${Math.round(position.maxHeight)}px`
  style.left = `${Math.round(position.left)}px`
  style.top = `${Math.round(position.top)}px`
}

/**
 * Keep one open portal popup placed against its anchor where CSS anchor
 * positioning is unavailable, tracking resize and scrolling.
 * @param options - open state, anchor and popup refs, readiness, and placement rules.
 */
export function useAnchoredPopup(options: AnchoredPopupOptions): void {
  const { open, anchorRef, popupRef, ready = true } = options
  const placementKey = options.placements.join(' ')
  const gap = options.gap
  const margin = options.margin
  const matchAnchorWidth = options.matchAnchorWidth === true
  useLayoutEffect(() => {
    if (!open || !ready || supportsAnchorPositioning()) return
    const popup = popupRef.current
    if (popup === null) return
    let frame = 0
    const placements = placementKey.split(' ') as AnchorPlacement[]
    const placeNow = (): void => {
      frame = 0
      const anchor = anchorRef.current
      if (anchor === null) return
      placeAnchoredPopup(anchor.getBoundingClientRect(), popup, { placements, gap, margin, matchAnchorWidth })
    }
    const schedule = (): void => {
      if (frame !== 0) return
      frame = requestAnimationFrame(placeNow)
    }
    placeNow()
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    observer?.observe(popup)
    if (anchorRef.current !== null) observer?.observe(anchorRef.current)
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      observer?.disconnect()
    }
  }, [open, ready, placementKey, gap, margin, matchAnchorWidth, anchorRef, popupRef])
}
