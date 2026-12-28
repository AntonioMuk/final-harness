import type { IconProps } from './icons/props.ts'
import { FISH_LOGO_PATH } from './FishLogo.tsx'

/** Display options for the official FinalHarness brand wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading blue brand tile; defaults to true. */
  includeMark?: boolean | undefined
}

/**
 * Render the FinalHarness brand wordmark: an optional blue brand tile followed by the product name.
 * @param props.size - height in px (default 24; width follows the wordmark viewBox).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading blue brand tile.
 * @returns the wordmark svg (aria-hidden decorative brand art).
 */
export function BrandWordmark({ size = 24, className, includeMark = true }: BrandWordmarkProps) {
  const width = includeMark ? 182 : 156
  return (
    <svg
      width={(size * width) / 24}
      height={size}
      className={className}
      viewBox={includeMark ? '0 0 182 24' : '26 0 156 24'}
      fill="none"
      aria-hidden="true"
    >
      {includeMark && (
        <g transform="scale(0.375)">
          <rect width="64" height="64" rx="14.4" fill="#2563EB" />
          <path d={FISH_LOGO_PATH} fill="#FFFFFF" fillRule="evenodd" transform="translate(15.75 11.37) scale(0.09283)" />
        </g>
      )}
      <text
        x={includeMark ? 31 : 28}
        y="17.2"
        fill="currentColor"
        fontFamily="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
        fontSize="15.5"
        fontWeight="600"
      >FinalHarness</text>
    </svg>
  )
}
