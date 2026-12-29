/** Minimal execa-compatible subprocess runner for Node 16, covering the options used by Host package tools. */

import { spawn, spawnSync, type ChildProcess, type StdioOptions } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'

type FileRedirection = { readonly file: string; readonly append?: boolean }
type StdioOption = 'pipe' | 'ignore' | 'inherit' | number | null | undefined | FileRedirection

/** Options accepted by {@link execaCompat}. */
export interface ExecaCompatOptions {
  /** Working directory of the child process. */
  cwd?: string
  /** Environment overrides merged with the parent environment unless `extendEnv` is false. */
  env?: Readonly<Record<string, string | undefined>>
  /** Whether to merge the parent environment; defaults to true. */
  extendEnv?: boolean
  /** Whether a failed process rejects instead of resolving; defaults to true. */
  reject?: boolean
  /** Standard input destination. */
  stdin?: StdioOption
  /** Text written to standard input before closing it. */
  input?: string
  /** Standard output destination. */
  stdout?: StdioOption
  /** Standard error destination. */
  stderr?: StdioOption
  /** Whether to buffer pipe output into the result; defaults to true. */
  buffer?: boolean
  /** Cancels the process when aborted. */
  cancelSignal?: AbortSignal
  /** Terminates the process after this many milliseconds. */
  timeout?: number
  /** Terminates the whole process tree on cancellation, timeout, or `kill()`. */
  killDescendants?: boolean
  /** Signal used for termination; defaults to SIGTERM. */
  killSignal?: NodeJS.Signals | number
  /** 'buffer' keeps raw bytes; any other value decodes UTF-8 text. */
  encoding?: string
  /** Whether to strip one trailing newline from text output; defaults to true. */
  stripFinalNewline?: boolean
  /** Per-stream buffered output cap in bytes, or one shared numeric cap. */
  maxBuffer?: number | { readonly stdout?: number; readonly stderr?: number }
  /** Hide the child window on Windows. */
  windowsHide?: boolean
}

/** Result resolved by the compatibility subprocess runner. */
export interface ExecaCompatResult {
  /** File that was executed. */
  readonly command: string
  /** Escaped command line for diagnostics. */
  readonly escapedCommand: string
  /** Process exit code when it exited normally. */
  readonly exitCode: number | undefined
  /** Captured standard output. */
  readonly stdout: string | Buffer | undefined
  /** Captured standard error. */
  readonly stderr: string | Buffer | undefined
  /** Whether the invocation failed. */
  readonly failed: boolean
  /** Whether the timeout terminated the process. */
  readonly timedOut: boolean
  /** Whether cancellation terminated the process. */
  readonly isCanceled: boolean
  /** Whether output exceeded the configured cap. */
  readonly isMaxBuffer: boolean
  /** Whether the runner terminated the process. */
  readonly killed: boolean
  /** Terminating signal when the process ended by signal. */
  readonly signal: string | undefined
  /** Spawn error code such as ENOENT. */
  readonly code: string | undefined
  /** One-line failure description. */
  readonly shortMessage: string
  /** Underlying failure message without the command line, when the invocation failed. */
  readonly originalMessage?: string
}

/** Child process handle that is also awaitable for its completion result. */
export interface ExecaCompatChild extends PromiseLike<ExecaCompatResult> {
  /** Child process identifier when spawning succeeded. */
  readonly pid: number | undefined
  /** Raw standard output stream when piped. */
  readonly stdout: NodeJS.ReadableStream | null
  /** Raw standard error stream when piped. */
  readonly stderr: NodeJS.ReadableStream | null
  /** Underlying Node child process used for exit observation. */
  readonly nodeChildProcess: ChildProcess
  /** Terminate the process, or its tree when `killDescendants` is enabled. */
  kill(signal?: NodeJS.Signals | number): boolean
}

function quoteArgument(value: string): string {
  return /^[\w./:@%+=,-]+$/u.test(value) ? value : JSON.stringify(value)
}

function commandLine(file: string, args: readonly string[]): string {
  return [file, ...args].map(quoteArgument).join(' ')
}

function decode(buffer: Buffer, bufferEncoding: boolean, stripFinalNewline: boolean): string | Buffer {
  if (bufferEncoding) return buffer
  const text = buffer.toString('utf8')
  return stripFinalNewline ? text.replace(/\r?\n$/u, '') : text
}

function isFileRedirection(option: StdioOption): option is FileRedirection {
  return typeof option === 'object' && option !== null && 'file' in option
}

function resolveStdioOption(option: StdioOption, fallback: 'pipe' | 'ignore' | 'inherit'): 'pipe' | 'ignore' | 'inherit' | number {
  if (isFileRedirection(option)) return openSync(option.file, option.append === true ? 'a' : 'w')
  if (option === undefined || option === null) return fallback
  return option
}

function killTree(
  pid: number | undefined, child: ChildProcess, signal: NodeJS.Signals | number | undefined, tree: boolean, detached: boolean,
): boolean {
  if (pid === undefined) return false
  if (tree) {
    if (process.platform === 'win32') {
      try {
        spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      } catch (_error) {
        // Fall through to the direct child kill below.
      }
    } else if (detached) {
      try {
        return process.kill(-pid, signal ?? 'SIGTERM')
      } catch (_error) {
        // The process group may already be gone; try the direct child below.
      }
    }
  }
  try {
    return child.kill(signal ?? 'SIGTERM')
  } catch (_error) {
    return false
  }
}

/**
 * Spawn one command with the subset of execa's API used by the package manager and plugin market.
 * @param file - Executable to run.
 * @param args - Command arguments.
 * @param options - Process, output, cancellation, and timeout options.
 * @returns An awaitable child handle exposing streams and the underlying Node child process.
 */
export function execaCompat(file: string, args: readonly string[] = [], options: ExecaCompatOptions = {}): ExecaCompatChild {
  const bufferEncoding = options.encoding === 'buffer'
  const stripFinalNewline = options.stripFinalNewline !== false
  const detached = options.killDescendants === true && process.platform !== 'win32'
  const openedFds: number[] = []
  const stdio: StdioOptions = [
    resolveStdioOption(options.stdin, 'pipe'),
    resolveStdioOption(options.stdout, 'pipe'),
    resolveStdioOption(options.stderr, 'pipe'),
  ]
  for (const value of stdio) if (typeof value === 'number') openedFds.push(value)

  let env: NodeJS.ProcessEnv
  if (options.extendEnv === false) {
    env = {}
    for (const [key, value] of Object.entries(options.env ?? {})) if (value !== undefined) env[key] = value
  } else {
    env = { ...process.env, ...options.env }
  }

  const child = spawn(file, [...args], {
    cwd: options.cwd,
    env,
    stdio,
    detached,
    windowsHide: options.windowsHide ?? true,
  })
  for (const fd of openedFds) {
    try {
      closeSync(fd)
    } catch (_error) {
      // The child owns its duplicated handle once spawn returned.
    }
  }
  if (child.stdin !== null) {
    if (options.input !== undefined) child.stdin.end(options.input)
    else if (options.stdin === undefined) child.stdin.end()
  }

  const bufferOutput = options.buffer !== false
  const numericCap = typeof options.maxBuffer === 'number' ? options.maxBuffer : undefined
  const stdoutCap = typeof options.maxBuffer === 'object' ? options.maxBuffer.stdout : numericCap
  const stderrCap = typeof options.maxBuffer === 'object' ? options.maxBuffer.stderr : numericCap
  const stdoutChunks: Buffer[] = []
  const stderrChunks: Buffer[] = []
  let stdoutBytes = 0
  let stderrBytes = 0
  let isMaxBuffer = false
  let timedOut = false
  let isCanceled = false
  let killed = false
  let exitCode: number | undefined
  let signalName: string | undefined
  let spawnError: NodeJS.ErrnoException | undefined
  let finished = false
  let timer: NodeJS.Timeout | undefined

  const kill = (signal?: NodeJS.Signals | number): boolean => {
    killed = true
    return killTree(child.pid, child, signal ?? options.killSignal, options.killDescendants === true, detached)
  }

  const collect = (stream: NodeJS.ReadableStream | null, chunks: Buffer[], kind: 'stdout' | 'stderr'): void => {
    if (stream === null || !bufferOutput) return
    const cap = kind === 'stdout' ? stdoutCap : stderrCap
    stream.on('data', (raw: Buffer | string) => {
      if (isMaxBuffer) return
      let chunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
      const current = kind === 'stdout' ? stdoutBytes : stderrBytes
      if (cap !== undefined && current + chunk.length > cap) {
        chunk = chunk.subarray(0, Math.max(0, cap - current))
        isMaxBuffer = true
        kill()
      }
      chunks.push(chunk)
      if (kind === 'stdout') stdoutBytes += chunk.length
      else stderrBytes += chunk.length
    })
  }
  collect(child.stdout, stdoutChunks, 'stdout')
  collect(child.stderr, stderrChunks, 'stderr')

  const onAbort = (): void => {
    if (finished) return
    isCanceled = true
    kill()
  }
  if (options.cancelSignal?.aborted === true) queueMicrotask(onAbort)
  else options.cancelSignal?.addEventListener('abort', onAbort, { once: true })

  if (options.timeout !== undefined) {
    timer = setTimeout(() => {
      if (finished) return
      timedOut = true
      kill()
    }, options.timeout)
  }

  const promise = new Promise<ExecaCompatResult>((resolvePromise, rejectPromise) => {
    const finish = (): void => {
      if (finished) return
      finished = true
      if (timer !== undefined) clearTimeout(timer)
      options.cancelSignal?.removeEventListener('abort', onAbort)
      const failed = spawnError !== undefined || timedOut || isCanceled || isMaxBuffer || exitCode !== 0
      const shortMessage = failed
        ? spawnError !== undefined
          ? `Command failed with ${String(spawnError.code ?? spawnError.message)}: ${commandLine(file, args)}`
          : timedOut
            ? `Command timed out after ${String(options.timeout)} milliseconds: ${commandLine(file, args)}`
            : isCanceled
              ? `Command was canceled: ${commandLine(file, args)}`
              : isMaxBuffer
                ? `Command failed with max buffer exceeded: ${commandLine(file, args)}`
                : `Command failed with exit code ${String(exitCode)}: ${commandLine(file, args)}`
        : ''
      const result: ExecaCompatResult = {
        command: commandLine(file, args),
        escapedCommand: commandLine(file, args),
        exitCode,
        stdout: bufferEncoding
          ? (bufferOutput ? Buffer.concat(stdoutChunks) : undefined)
          : (bufferOutput ? decode(Buffer.concat(stdoutChunks), false, stripFinalNewline) : undefined),
        stderr: bufferEncoding
          ? (bufferOutput ? Buffer.concat(stderrChunks) : undefined)
          : (bufferOutput ? decode(Buffer.concat(stderrChunks), false, stripFinalNewline) : undefined),
        failed,
        timedOut,
        isCanceled,
        isMaxBuffer,
        killed,
        signal: signalName,
        code: spawnError?.code,
        shortMessage,
        ...(spawnError === undefined ? {} : { originalMessage: spawnError.message }),
      }
      if (failed && options.reject !== false) {
        const error = Object.assign(spawnError ?? new Error(shortMessage), result)
        rejectPromise(error)
      } else {
        resolvePromise(result)
      }
    }
    child.once('error', (error: NodeJS.ErrnoException) => {
      spawnError = error
      if (child.pid === undefined) queueMicrotask(finish)
    })
    child.once('exit', (code, signal) => {
      exitCode = code ?? undefined
      signalName = signal ?? undefined
    })
    child.once('close', (code, signal) => {
      if (exitCode === undefined && code !== null) exitCode = code ?? undefined
      if (signalName === undefined && signal !== null) signalName = signal ?? undefined
      finish()
    })
  })

  const nodeChildProcess = child
  return {
    pid: child.pid,
    stdout: child.stdout,
    stderr: child.stderr,
    nodeChildProcess,
    kill,
    then: (onFulfilled, onRejected) => promise.then(onFulfilled, onRejected),
  }
}
