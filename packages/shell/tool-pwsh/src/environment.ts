/** Shell guidance for legacy Windows environments where Unix utilities are unavailable. */
import { release as osRelease } from 'node:os'

/** Human-readable Windows version labels for legacy releases. */
function legacyWindowsLabel(major: number, minor: number): string | undefined {
  if (major >= 10) return undefined
  if (major === 6 && minor === 1) return 'Windows 7'
  return 'legacy Windows'
}

/**
 * Build the per-host runtime environment sentence for Windows releases older than Windows 10.
 * @param platform - process platform, injectable for tests.
 * @param release - operating system release, injectable for tests.
 * @returns guidance text, or empty on non-Windows and current Windows releases.
 */
export function legacyWindowsPowerShellGuidance(platform: string = process.platform, release: string = osRelease()): string {
  if (platform !== 'win32') return ''
  const match = /^(\d+)\.(\d+)/u.exec(release)
  if (match === null) return ''
  const label = legacyWindowsLabel(Number(match[1]), Number(match[2]))
  if (label === undefined) return ''
  return `Runtime environment: ${label} with Windows PowerShell. Unix utilities such as grep, sed, awk, ls, cat, head, tail, and find are not built in and may be unavailable; do not run them in pwsh. Use the grep, glob, and read tools for file searching and reading, or PowerShell cmdlets such as Select-String, Get-ChildItem, and Get-Content.`
}
