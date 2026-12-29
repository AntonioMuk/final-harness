/** Node 16-compatible PATH executable lookup replacing which-command's unsupported `/v` regex. */
import { constants as fsConstants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, extname, resolve } from 'node:path'

/** Inputs for looking up one executable. */
export interface WhichCommandOptions {
  /** Working directory for relative commands and relative PATH entries. */
  cwd?: string
  /** PATH text to search; defaults to the process PATH. */
  path?: string
  /** Windows PATHEXT text; defaults to the process PATHEXT or standard extensions. */
  pathExt?: string
}

const DEFAULT_PATH_EXT = '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC'

function windowsExtensions(command: string, pathExt: string): readonly string[] {
  const extensions = pathExt.split(delimiter).filter(Boolean)
  const extension = extname(command).toLowerCase()
  if (extension !== '' && extensions.some(candidate => candidate.toLowerCase() === extension)) return ['', ...extensions]
  return extensions
}

function* candidatePaths(command: string, cwd: string, searchPath: string, pathExt: string): Generator<string> {
  const windows = process.platform === 'win32'
  const extensions = windows ? windowsExtensions(command, pathExt) : ['']
  const separator = windows ? /[\\/]/ : /\//
  if (separator.test(command)) {
    const base = resolve(cwd, command)
    for (const extension of extensions) yield base + extension
    return
  }
  const directories = [...(windows ? [cwd] : []), ...searchPath.split(delimiter)]
  for (const directory of directories) {
    const unquoted = windows && directory.length > 1 && directory.startsWith('"') && directory.endsWith('"')
      ? directory.slice(1, -1)
      : directory
    if (unquoted === '') continue
    const base = resolve(cwd, unquoted, command)
    for (const extension of extensions) yield base + extension
  }
}

async function isExecutable(filePath: string): Promise<boolean> {
  const windows = process.platform === 'win32'
  let stats
  try {
    stats = await stat(filePath)
  } catch (error) {
    return windows && (error as NodeJS.ErrnoException).code === 'EACCES'
  }
  if (!stats.isFile()) return false
  if (windows) return true
  try {
    await access(filePath, fsConstants.X_OK)
    return true
  } catch (_error) {
    // A file without execute permission is not a command.
    return false
  }
}

/**
 * Find an executable the way the platform shell resolves a command name.
 * @param command - Executable name or path to look up.
 * @param options - Working directory, PATH, and PATHEXT overrides.
 * @returns The first matching executable path, or undefined when none exists.
 */
export async function whichCommand(command: string, options: WhichCommandOptions = {}): Promise<string | undefined> {
  if (command.length === 0) throw new TypeError('Expected a non-empty string.')
  const cwd = options.cwd ?? process.cwd()
  const searchPath = options.path ?? process.env.PATH ?? (process.platform === 'win32' ? process.env.Path : undefined) ?? ''
  const pathExt = options.pathExt ?? process.env.PATHEXT ?? DEFAULT_PATH_EXT
  for (const candidate of candidatePaths(command, cwd, searchPath, pathExt)) {
    if (await isExecutable(candidate)) return candidate
  }
  return undefined
}
