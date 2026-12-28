/** Animated brand-glyph mask and static SVG fallback for the running Chat status. */
import { FISH_LOGO_PATH } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './ChatView.module.css'

/**
 * Render the decorative running icon; the APNG asset owns its animation timing.
 * @returns mask and static SVG selected by browser capabilities and accessibility preferences.
 */
export function RunningWhaleTail() {
  return (
    <span className={css.runningIcon} aria-hidden="true">
      <span className={css.runningWhaleAnimated} />
      <svg className={css.runningWhaleStill} width="100%" height="100%" viewBox="0 0 16 16" fill="none">
        <path d={FISH_LOGO_PATH} fill="currentColor" fillRule="evenodd" transform="translate(2.415 1) scale(0.031835)" />
      </svg>
    </span>
  )
}
