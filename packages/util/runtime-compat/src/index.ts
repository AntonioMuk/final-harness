/** Shared compatibility helpers and runtime installation for Node 16 / Electron 22 Hosts. */

export {
  Agent, fetch, FormData, getGlobalDispatcher, Headers, Pool, ProxyAgent, Request, Response, setGlobalDispatcher,
} from 'undici'
export { Blob } from 'node:buffer'
export {
  aborted,
  addAbortListener,
  anySignal,
  getBuiltinModule,
  getSystemErrorMessage,
  globSync,
  isMainModule,
  isUtf8,
  mapGroupBy,
  moduleDirname,
  moduleFilename,
  resolveModuleUrl,
  stripTypeScriptTypes,
  structuredClone,
  toSorted,
  withResolvers,
  type PromiseWithResolvers,
} from './helpers.ts'
export { parseEnv } from './env.ts'
export { whichCommand, type WhichCommandOptions } from './which.ts'
export { execaCompat, type ExecaCompatChild, type ExecaCompatOptions, type ExecaCompatResult } from './exec.ts'
export {
  constants as zlibConstants,
  createZstdCompress,
  createZstdDecompress,
  zstdAvailable,
  zstdCompressAsync,
  zstdCompressSync,
  zstdDecompressAsync,
  zstdDecompressSync,
  type ZstdOptions,
} from './zlib.ts'
export {
  DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
  type StatementResultingChanges,
  type StatementSync,
} from './sqlite.ts'
export { installRuntimeCompatibility } from './install.ts'

import { installRuntimeCompatibility } from './install.ts'

installRuntimeCompatibility()
