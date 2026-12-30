/** Legacy Windows PowerShell guidance detection. */
import { describe, expect, it } from 'vitest'
import { legacyWindowsPowerShellGuidance } from '../src/environment.ts'

describe('legacy Windows PowerShell guidance', () => {
  it('names Windows 7 and points to the search/read tools instead of Unix utilities', () => {
    const guidance = legacyWindowsPowerShellGuidance('win32', '6.1.7601')
    expect(guidance).toContain('Windows 7')
    expect(guidance).toContain('grep')
    expect(guidance).toContain('Select-String')
    expect(guidance).toContain('grep, glob, and read tools')
  })

  it('omits guidance on current Windows, POSIX, and unparseable releases', () => {
    expect(legacyWindowsPowerShellGuidance('win32', '10.0.22631')).toBe('')
    expect(legacyWindowsPowerShellGuidance('linux', '6.1.0')).toBe('')
    expect(legacyWindowsPowerShellGuidance('win32', 'unknown')).toBe('')
  })
})
