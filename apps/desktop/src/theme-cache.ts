/** Local shell appearance cache so the boot document paints the user's saved theme before the Host is ready. */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Built-in theme preference understood by the shell and Host appearance settings. */
export type DesktopThemePreference = 'light' | 'dark' | 'system'

const THEME_CACHE_FILE = 'desktop-theme.json'

function isThemePreference(value: unknown): value is DesktopThemePreference {
  return value === 'light' || value === 'dark' || value === 'system'
}

/**
 * Read the shell's last known theme preference.
 * @param userData - Electron application user-data directory.
 * @returns the cached preference, or undefined when absent or unreadable.
 */
export function readDesktopThemeCache(userData: string): DesktopThemePreference | undefined {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(userData, THEME_CACHE_FILE), 'utf8'))
    if (typeof raw !== 'object' || raw === null || !('preference' in raw)) return undefined
    return isThemePreference(raw.preference) ? raw.preference : undefined
  } catch {
    return undefined
  }
}

/**
 * Persist the shell's theme preference for the next boot document.
 * @param userData - Electron application user-data directory.
 * @param preference - current built-in preference.
 */
export function writeDesktopThemeCache(userData: string, preference: DesktopThemePreference): void {
  try {
    mkdirSync(userData, { recursive: true })
    writeFileSync(join(userData, THEME_CACHE_FILE), JSON.stringify({ preference }))
  } catch (error) {
    console.warn('desktop appearance: failed to save theme cache', error)
  }
}

/**
 * Read the desktop profile's `ui-theme` preference before any Host starts, so an
 * upgrade without a shell cache still paints the saved theme on its first boot
 * screen.
 * @param profileDir - resolved desktop profile directory.
 * @returns the profile preference, or undefined when the profile has no override.
 */
export function readProfileThemePreference(profileDir: string): DesktopThemePreference | undefined {
  let text: string
  try {
    text = readFileSync(join(profileDir, 'cordis.patch.yml'), 'utf8')
  } catch {
    return undefined
  }
  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? ''
    if (!/^-\s+id:\s*['"]?ui-theme['"]?\s*(?:#.*)?$/u.test(line)) continue
    for (let inner = index + 1; inner < lines.length; inner++) {
      const next = lines[inner] ?? ''
      if (/^-\s/u.test(next)) break
      const match = /^\s+preference:\s*['"]?(light|dark|system)['"]?\s*(?:#.*)?$/u.exec(next)
      if (match !== null) return match[1] as DesktopThemePreference
    }
  }
  return undefined
}
