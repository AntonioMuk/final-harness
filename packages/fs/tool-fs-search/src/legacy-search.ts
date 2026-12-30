/**
 * JavaScript file discovery fallback for legacy Windows, whose bundled ripgrep binary requires newer
 * Windows APIs. It supports the argv subset `glob` and `grep` generate and emits ripgrep's JSON records.
 * @module @deepseek-ai/dsh-tool-fs-search/legacy-search
 */
import { promises as fs } from 'node:fs'
import { release as osRelease } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Structured request used when the ripgrep binary cannot run on this machine. */
export interface LegacySearchInput {
  readonly kind: 'grep' | 'glob'
  readonly pattern: string
  readonly path?: string
  readonly include?: string
}

/** Search result before adding the resolved workdir. */
export interface LegacySearchOutput {
  readonly stdout: string
  readonly exitCode: number
  readonly stderr: string
}

const VCS_NAMES = new Set(['.git', '.svn', '.hg', '.bzr', '.jj', '.sl'])

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

/**
 * Whether the Host runs on Windows older than Windows 10, where the bundled ripgrep executable
 * imports APIs unavailable to the loader.
 * @param platform - process platform, injectable for tests.
 * @param release - operating system release, injectable for tests.
 * @returns true on Windows releases older than 10.
 */
export function isLegacyWindows(platform: string = process.platform, release: string = osRelease()): boolean {
  if (platform !== 'win32') return false
  const major = Number.parseInt(release.split('.')[0] ?? '', 10)
  return Number.isFinite(major) && major < 10
}

interface IgnoreRule {
  readonly regex: RegExp
  readonly negated: boolean
  readonly directoryOnly: boolean
  readonly base: string
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+?.]/gu, '\\$&')
}

/** Expand the first `{a,b}` group, yielding one pattern per alternative. */
function expandBraces(pattern: string, budget: { remaining: number }): string[] {
  const open = pattern.indexOf('{')
  if (open === -1 || budget.remaining <= 0) return [pattern]
  let depth = 0
  let close = -1
  for (let index = open; index < pattern.length; index++) {
    if (pattern[index] === '{') depth += 1
    else if (pattern[index] === '}') {
      depth -= 1
      if (depth === 0) { close = index; break }
    }
  }
  if (close === -1 || budget.remaining <= 0) return [pattern]
  const body = pattern.slice(open + 1, close)
  const alternatives: string[] = []
  let start = 0
  depth = 0
  for (let index = 0; index < body.length; index++) {
    if (body[index] === '{') depth += 1
    else if (body[index] === '}') depth -= 1
    else if (body[index] === ',' && depth === 0) {
      alternatives.push(body.slice(start, index))
      start = index + 1
    }
  }
  alternatives.push(body.slice(start))
  const results: string[] = []
  for (const alternative of alternatives) {
    budget.remaining -= 1
    for (const expanded of expandBraces(pattern.slice(0, open) + alternative + pattern.slice(close + 1), budget)) {
      results.push(expanded)
      if (budget.remaining <= 0) break
    }
    if (budget.remaining <= 0) break
  }
  return results.length === 0 ? [pattern] : results
}

/** Convert one brace-expanded glob to an anchored regular expression source. */
function globSource(pattern: string): string {
  let source = ''
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index] as string
    if (char === '*') {
      const next = pattern[index + 1]
      if (next === '*') {
        index += 1
        if (pattern[index + 1] === '/') {
          index += 1
          source += '(?:.*/)?'
        } else {
          source += '.*'
        }
      } else {
        source += '[^/]*'
      }
    } else if (char === '?') {
      source += '[^/]'
    } else if (char === '[') {
      const close = pattern.indexOf(']', index + 1)
      if (close === -1) {
        source += '\\['
      } else {
        let body = pattern.slice(index + 1, close)
        if (body.startsWith('!')) body = `^${body.slice(1)}`
        source += `[${body}]`
        index = close
      }
    } else if (char === '\\' && pattern[index + 1] !== undefined) {
      index += 1
      source += escapeRegExp(pattern[index] as string)
    } else {
      source += escapeRegExp(char)
    }
  }
  return source
}

interface CompiledGlob {
  readonly regex: RegExp
  readonly basenameOnly: boolean
}

/** Compile a user glob, or report its syntax error. */
function compileGlob(pattern: string): CompiledGlob | string {
  let escaped = false
  let classDepth = 0
  for (const char of pattern) {
    if (escaped) { escaped = false; continue }
    if (char === '\\') { escaped = true; continue }
    if (char === '[') classDepth += 1
    else if (char === ']' && classDepth > 0) classDepth -= 1
  }
  if (escaped || classDepth !== 0) return 'error parsing glob'
  const anchored = pattern.startsWith('/') || pattern.includes('/')
  const normalized = pattern.startsWith('/') ? pattern.slice(1) : pattern
  const budget = { remaining: 128 }
  const sources = expandBraces(normalized, budget).map(globSource)
  const combined = sources.length === 1 ? sources[0] as string : `(?:${sources.join('|')})`
  return { regex: new RegExp(`^${combined}$`, 'u'), basenameOnly: !anchored }
}

/** Match a compiled glob against a workdir-relative forward-slash path. */
function matchGlob(compiled: CompiledGlob, path: string): boolean {
  const candidate = compiled.basenameOnly ? path.slice(path.lastIndexOf('/') + 1) : path
  return compiled.regex.test(candidate)
}

/** Normalize one relative path to forward slashes without a leading `./`. */
function slashPath(path: string): string {
  return path.split(sep).join('/').replace(/^\.\//u, '')
}

/** Parse a `.gitignore` line into one ignore rule rooted at `base`. */
function parseIgnoreRule(line: string, base: string): IgnoreRule | undefined {
  let pattern = line.trim()
  if (pattern.length === 0 || pattern.startsWith('#')) return undefined
  let negated = false
  if (pattern.startsWith('!')) { negated = true; pattern = pattern.slice(1) }
  if (pattern.length === 0) return undefined
  let directoryOnly = false
  if (pattern.endsWith('/')) { directoryOnly = true; pattern = pattern.slice(0, -1) }
  const anchored = pattern.startsWith('/') || pattern.includes('/')
  if (pattern.startsWith('/')) pattern = pattern.slice(1)
  const compiled = compileGlob(pattern)
  if (typeof compiled === 'string') return undefined
  const source = anchored ? `^${compiled.regex.source.slice(1)}` : `(?:^|/)${compiled.regex.source.slice(1)}`
  return { regex: new RegExp(source, 'u'), negated, directoryOnly, base }
}

/** Collect ignore rules from `.gitignore` files encountered during traversal. */
async function readIgnoreFile(directory: string, base: string, rules: IgnoreRule[]): Promise<void> {
  let text: string
  try {
    text = await fs.readFile(join(directory, '.gitignore'), 'utf8')
  } catch {
    return
  }
  for (const line of text.split(/\r?\n/u)) {
    const rule = parseIgnoreRule(line, base)
    if (rule !== undefined) rules.push(rule)
  }
}

/** Last matching rule for a directory-relative path, the way gitignore application works. */
function isIgnored(rules: readonly IgnoreRule[], relativePath: string, directory: boolean): boolean {
  let ignored = false
  for (const rule of rules) {
    if (rule.directoryOnly && !directory) continue
    let scoped: string
    if (rule.base === '') scoped = relativePath
    else if (relativePath.startsWith(`${rule.base}/`)) scoped = relativePath.slice(rule.base.length + 1)
    else continue
    if (scoped.length === 0) continue
    if (rule.regex.test(scoped)) ignored = !rule.negated
  }
  return ignored
}

/** Walk files under `root`, skipping symlinks, optionally honoring hidden entries and gitignore rules. */
async function walkFiles(
  root: string,
  honorIgnore: boolean,
  signal: AbortSignal | undefined,
  onFile: (fullPath: string, relativePath: string) => Promise<void> | void,
): Promise<void> {
  const rules: IgnoreRule[] = []
  const visit = async (directory: string, relativeDir: string): Promise<void> => {
    if (isAborted(signal)) return
    if (honorIgnore) await readIgnoreFile(directory, relativeDir, rules)
    let entries
    try {
      entries = await fs.readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (isAborted(signal)) return
      if (entry.isSymbolicLink()) continue
      const name = entry.name
      if (VCS_NAMES.has(name)) continue
      if (honorIgnore && name.startsWith('.')) continue
      const relativePath = relativeDir.length === 0 ? name : `${relativeDir}/${name}`
      if (honorIgnore && isIgnored(rules, relativePath, entry.isDirectory())) continue
      const fullPath = join(directory, name)
      if (entry.isDirectory()) {
        await visit(fullPath, relativePath)
      } else if (entry.isFile()) {
        await onFile(fullPath, relativePath)
      }
    }
  }
  await visit(root, '')
}

/** Resolve the displayed path relative to the workdir when it lies inside it. */
function displayPath(fullPath: string, workdir: string): string {
  const rel = relative(workdir, fullPath)
  if (rel.length === 0) return '.'
  if (isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)) return fullPath
  return slashPath(rel)
}

function regexFromPattern(pattern: string): RegExp | string {
  let source = pattern
  let flags = 'u'
  const inline = /^\(\?([ims]+)\)/u.exec(source)
  if (inline !== null) {
    flags = `${Array.from(new Set(`${flags}${inline[1] ?? ''}`.replaceAll('u', ''))).join('')}u`
    source = source.slice(inline[0].length)
  }
  try {
    return new RegExp(source, flags)
  } catch (error: unknown) {
    if (error instanceof SyntaxError) {
      try {
        return new RegExp(source, flags.replace('u', ''))
      } catch (_secondError) {
        return `regex parse error: ${error.message}`
      }
    }
    return `regex parse error: ${String(error)}`
  }
}

/** Run one grep search over files beneath the target path. */
async function grepSearch(
  input: LegacySearchInput,
  workdir: string,
  signal: AbortSignal | undefined,
): Promise<LegacySearchOutput> {
  const regex = regexFromPattern(input.pattern)
  if (typeof regex === 'string') return { stdout: '', exitCode: 2, stderr: regex }
  let include: CompiledGlob | undefined
  if (input.include !== undefined) {
    const compiled = compileGlob(input.include)
    if (typeof compiled === 'string') return { stdout: '', exitCode: 2, stderr: 'error parsing glob: invalid include' }
    include = compiled
  }
  const target = resolve(workdir, input.path ?? '.')
  const lines: string[] = []
  let diagnostics = ''
  const append = (line: string): void => {
    lines.push(line)
  }
  const searchFile = async (fullPath: string): Promise<void> => {
    if (isAborted(signal)) return
    const shown = displayPath(fullPath, workdir)
    if (include !== undefined && !matchGlob(include, shown)) return
    let bytesOfFile: Buffer
    try {
      bytesOfFile = await fs.readFile(fullPath)
    } catch (error: unknown) {
      diagnostics += `${shown}: ${String(error)}\n`
      return
    }
    if (bytesOfFile.includes(0)) return
    const text = bytesOfFile.toString('utf8')
    const fileLines = text.split('\n')
    if (fileLines.at(-1) === '') fileLines.pop()
    for (let index = 0; index < fileLines.length; index++) {
      if (isAborted(signal)) return
      const rawLine = (fileLines[index] as string).replace(/\r$/u, '')
      if (!regex.test(rawLine)) continue
      append(JSON.stringify({
        type: 'match',
        data: {
          path: { text: shown },
          line_number: index + 1,
          lines: { text: `${rawLine}\n` },
          absolute_offset: 0,
          submatches: [],
        },
      }))
    }
  }
  let stats: Awaited<ReturnType<typeof fs.stat>>
  try {
    stats = await fs.stat(target)
  } catch (error: unknown) {
    return { stdout: '', exitCode: 2, stderr: `${input.path ?? '.'}: ${String(error)}` }
  }
  if (stats.isFile()) await searchFile(target)
  else if (stats.isDirectory()) {
    await walkFiles(target, true, signal, searchFile)
  } else {
    diagnostics += `${input.path ?? '.'}: unsupported target\n`
  }
  const output = lines.length === 0 ? '' : `${lines.join('\n')}\n`
  if (diagnostics.length > 0) return { stdout: output, exitCode: 2, stderr: diagnostics }
  return { stdout: output, exitCode: output.length === 0 ? 1 : 0, stderr: '' }
}

/** Run one glob discovery over files beneath the target path. */
async function globSearch(
  input: LegacySearchInput,
  workdir: string,
  signal: AbortSignal | undefined,
): Promise<LegacySearchOutput> {
  const pattern = compileGlob(input.pattern)
  if (typeof pattern === 'string') return { stdout: '', exitCode: 2, stderr: 'error parsing glob: invalid pattern' }
  const target = resolve(workdir, input.path ?? '.')
  const found: Array<{ path: string; mtimeMs: number }> = []
  const inspect = async (fullPath: string, _relativePath: string): Promise<void> => {
    if (isAborted(signal)) return
    const shown = displayPath(fullPath, workdir)
    if (!matchGlob(pattern, shown)) return
    let stats: Awaited<ReturnType<typeof fs.stat>>
    try {
      stats = await fs.stat(fullPath)
    } catch {
      return
    }
    found.push({ path: shown, mtimeMs: stats.mtimeMs })
  }
  let stats: Awaited<ReturnType<typeof fs.stat>>
  try {
    stats = await fs.stat(target)
  } catch (error: unknown) {
    return { stdout: '', exitCode: 2, stderr: `${input.path ?? '.'}: ${String(error)}` }
  }
  if (stats.isFile()) await inspect(target, displayPath(target, workdir))
  else if (stats.isDirectory()) {
    await walkFiles(target, false, signal, inspect)
  }
  found.sort((left, right) => right.mtimeMs - left.mtimeMs || left.path.localeCompare(right.path))
  const output = found.map(item => item.path).join('\n')
  return { stdout: output.length === 0 ? '' : `${output}\n`, exitCode: output.length === 0 ? 1 : 0, stderr: '' }
}

/**
 * Execute one `grep` or `glob` request without spawning ripgrep.
 * @param input - parsed tool arguments for the requested search kind.
 * @param workdir - resolved working directory; relative results are computed from it.
 * @param signal - abort signal checked between directory and file operations.
 * @returns ripgrep-compatible stdout, exit status, and diagnostics.
 */
export async function runLegacySearch(
  input: LegacySearchInput,
  workdir: string,
  signal: AbortSignal | undefined,
): Promise<LegacySearchOutput> {
  return input.kind === 'grep'
    ? await grepSearch(input, workdir, signal)
    : await globSearch(input, workdir, signal)
}
