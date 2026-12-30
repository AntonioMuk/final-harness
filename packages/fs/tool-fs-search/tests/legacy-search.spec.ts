/** Behavior of the JavaScript search fallback used on Windows releases older than Windows 10. */
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isLegacyWindows, runLegacySearch } from '../src/legacy-search.ts'

const roots: string[] = []

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-legacy-search-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('legacy Windows detection', () => {
  it.each([
    ['win32', '6.1.7601', true],
    ['win32', '6.3.9600', true],
    ['win32', '10.0.19045', false],
    ['linux', '6.1.7601', false],
  ] as const)('%s %s -> %s', (platform, release, expected) => {
    expect(isLegacyWindows(platform, release)).toBe(expected)
  })
})

describe('legacy grep', () => {
  it('matches lines, filters with include, and honors hidden and gitignore defaults', async () => {
    const root = await workspace()
    await mkdir(join(root, 'src', 'nested'), { recursive: true })
    await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(root, '.gitignore'), 'node_modules/\nignored.txt\n')
    await writeFile(join(root, 'src', 'a.ts'), 'const needle = 1\nconst other = 2\n')
    await writeFile(join(root, 'src', 'nested', 'b.ts'), '// needle\n')
    await writeFile(join(root, 'src', 'note.md'), 'needle\n')
    await writeFile(join(root, '.hidden.ts'), 'needle\n')
    await writeFile(join(root, 'ignored.txt'), 'needle\n')
    await writeFile(join(root, 'node_modules', 'pkg', 'index.ts'), 'needle\n')

    const result = await runLegacySearch({ kind: 'grep', pattern: 'needle', include: '*.ts' }, root, undefined)
    expect(result.exitCode).toBe(0)
    const records = result.stdout.trim().split('\n').map(line => JSON.parse(line) as {
      type: string
      data: { path: { text: string }; line_number: number; lines: { text: string } }
    })
    expect(records.map(record => [record.data.path.text, record.data.line_number, record.data.lines.text])).toEqual([
      ['src/a.ts', 1, 'const needle = 1\n'],
      ['src/nested/b.ts', 1, '// needle\n'],
    ])
  })

  it('returns exit 1 for no matches and invalid-pattern diagnostics for bad regexes', async () => {
    const root = await workspace()
    await writeFile(join(root, 'a.txt'), 'alpha\n')
    await expect(runLegacySearch({ kind: 'grep', pattern: 'missing' }, root, undefined)).resolves
      .toEqual({ stdout: '', exitCode: 1, stderr: '' })
    const invalid = await runLegacySearch({ kind: 'grep', pattern: '[' }, root, undefined)
    expect(invalid.exitCode).toBe(2)
    expect(invalid.stderr).toContain('regex parse error')
  })
})

describe('legacy glob', () => {
  it('discovers hidden files, excludes VCS metadata, and orders by modification time', async () => {
    const root = await workspace()
    await mkdir(join(root, 'src', 'nested'), { recursive: true })
    await mkdir(join(root, '.git'), { recursive: true })
    await writeFile(join(root, 'src', 'old.ts'), 'old\n')
    await writeFile(join(root, 'src', 'nested', 'new.ts'), 'new\n')
    await writeFile(join(root, 'src', 'nested', '.hidden.ts'), 'hidden\n')
    await writeFile(join(root, '.git', 'config'), 'git\n')
    const old = new Date('2020-01-01T00:00:00Z')
    const recent = new Date('2024-01-01T00:00:00Z')
    await utimes(join(root, 'src', 'old.ts'), old, old)
    await utimes(join(root, 'src', 'nested', 'new.ts'), recent, recent)
    await utimes(join(root, 'src', 'nested', '.hidden.ts'), recent, recent)

    const result = await runLegacySearch({ kind: 'glob', pattern: '**/*.ts' }, root, undefined)
    expect(result.exitCode).toBe(0)
    expect(result.stdout.trim().split('\n')).toEqual(['src/nested/.hidden.ts', 'src/nested/new.ts', 'src/old.ts'])
  })

  it('scopes to an explicit path and returns exit 1 when nothing matches', async () => {
    const root = await workspace()
    await mkdir(join(root, 'src'), { recursive: true })
    await writeFile(join(root, 'src', 'a.ts'), 'a\n')
    await writeFile(join(root, 'b.ts'), 'b\n')
    const result = await runLegacySearch({ kind: 'glob', pattern: '**/*.ts', path: 'src' }, root, undefined)
    expect(result).toEqual({ stdout: 'src/a.ts\n', exitCode: 0, stderr: '' })
    await expect(runLegacySearch({ kind: 'glob', pattern: '*.rs' }, root, undefined)).resolves
      .toEqual({ stdout: '', exitCode: 1, stderr: '' })
  })
})
