/** `node:sqlite` compatible facade backed by the builtin module or better-sqlite3 on Node 16 / Electron 22. */

import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Binding values accepted by SQLite statements. */
export type SQLInputValue = null | number | bigint | string | Uint8Array
/** Values read from SQLite rows. */
export type SQLOutputValue = null | number | bigint | string | Uint8Array
/** Result of a statement run. */
export interface StatementResultingChanges {
  readonly changes: number | bigint
  readonly lastInsertRowid: number | bigint
}

interface RawStatement {
  run(...params: SQLInputValue[]): StatementResultingChanges
  get(...params: SQLInputValue[]): Record<string, SQLOutputValue> | undefined
  all(...params: SQLInputValue[]): Record<string, SQLOutputValue>[]
  iterate?(...params: SQLInputValue[]): IterableIterator<Record<string, SQLOutputValue>>
}

interface RawDatabase {
  exec(sql: string): void
  prepare(sql: string): RawStatement
  close(): void
  readonly isTransaction?: boolean
  readonly inTransaction?: boolean
}

interface RawDatabaseConstructor {
  new (path: string, options?: Record<string, unknown>): RawDatabase
}

interface RawSqliteModule {
  DatabaseSync: RawDatabaseConstructor
}

/** Statement bound to a SQLite database connection. */
export interface StatementSync {
  run(...params: SQLInputValue[]): StatementResultingChanges
  get(...params: SQLInputValue[]): Record<string, SQLOutputValue> | undefined
  all(...params: SQLInputValue[]): Record<string, SQLOutputValue>[]
  iterate(...params: SQLInputValue[]): IterableIterator<Record<string, SQLOutputValue>>
}

/** SQLite database connection opened by path. */
export interface DatabaseSync {
  exec(sql: string): void
  prepare(sql: string): StatementSync
  close(): void
  readonly isTransaction: boolean
}

interface DatabaseSyncConstructor {
  new (path: string, options?: { timeout?: number; readOnly?: boolean }): DatabaseSync
}

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error ? String((error as { code?: unknown }).code) : undefined
}

function loadNativeSqlite(): RawSqliteModule | undefined {
  try {
    return createRequire(import.meta.url)('node:sqlite') as RawSqliteModule
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ERR_UNKNOWN_BUILTIN_MODULE' || code === 'MODULE_NOT_FOUND') return undefined
    throw error
  }
}

function loadBetterSqlite3(): RawDatabaseConstructor | undefined {
  const root = process.env.DSH_BETTER_SQLITE3_ROOT
  const base = root === undefined || root === ''
    ? import.meta.url
    : pathToFileURL(join(root, 'package.json')).href
  try {
    const loaded = createRequire(base)('better-sqlite3') as RawDatabaseConstructor | { default: RawDatabaseConstructor }
    return typeof loaded === 'function' ? loaded : loaded.default
  } catch {
    return undefined
  }
}

const NativeDatabaseSync = loadNativeSqlite()?.DatabaseSync
const BetterSqlite3 = NativeDatabaseSync === undefined ? loadBetterSqlite3() : undefined

class CompatStatementSync implements StatementSync {
  constructor(private readonly native: RawStatement) {}

  run(...params: SQLInputValue[]): StatementResultingChanges {
    return this.native.run(...params)
  }

  get(...params: SQLInputValue[]): Record<string, SQLOutputValue> | undefined {
    return this.native.get(...params)
  }

  all(...params: SQLInputValue[]): Record<string, SQLOutputValue>[] {
    return this.native.all(...params)
  }

  iterate(...params: SQLInputValue[]): IterableIterator<Record<string, SQLOutputValue>> {
    if (this.native.iterate !== undefined) return this.native.iterate(...params)
    return this.native.all(...params)[Symbol.iterator]()
  }
}

class CompatDatabaseSync implements DatabaseSync {
  private readonly native: RawDatabase

  constructor(path: string, options: { timeout?: number; readOnly?: boolean } = {}) {
    if (NativeDatabaseSync !== undefined) {
      this.native = new NativeDatabaseSync(path, options)
      return
    }
    if (BetterSqlite3 === undefined) {
      throw new Error('runtime-compat: node:sqlite is unavailable and no better-sqlite3 module was found')
    }
    this.native = new BetterSqlite3(path, {
      ...options.timeout === undefined ? {} : { timeout: options.timeout },
      ...options.readOnly === undefined ? {} : { readonly: options.readOnly },
    })
  }

  exec(sql: string): void {
    this.native.exec(sql)
  }

  prepare(sql: string): StatementSync {
    return new CompatStatementSync(this.native.prepare(sql))
  }

  close(): void {
    this.native.close()
  }

  get isTransaction(): boolean {
    return this.native.isTransaction ?? this.native.inTransaction ?? false
  }
}

/** `DatabaseSync` constructor matching `node:sqlite`. */
export const DatabaseSync: DatabaseSyncConstructor = CompatDatabaseSync
