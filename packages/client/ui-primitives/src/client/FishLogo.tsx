import type { IconProps } from './icons/props.ts'

/** Native viewBox of {@link FISH_LOGO_PATH} and the FinalHarness brand mark (width and height in user units). */
export const FISH_LOGO_VIEWBOX = { width: 24, height: 24 }

/** White F glyph path inside the 24-unit blue tile, exported for consumers that compose their own svg around the mark. */
export const FISH_LOGO_PATH = 'M7.734 5.391h8.672v3.281h-5.625v2.227h4.805v3.164h-4.805v5.344h-3.047z'

/**
 * Render the FinalHarness brand mark: a blue rounded tile carrying a white F.
 * @param props.size - square edge in px (default 24).
 * @param props.className - extra class for layout placement.
 * @returns the brand-mark svg (aria-hidden; pair with the wordmark for accessibility).
 */
export function FishLogo({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <rect width="24" height="24" rx="5.4" fill="#2563EB" />
      <path d={FISH_LOGO_PATH} fill="#FFFFFF" />
    </svg>
  )
}
