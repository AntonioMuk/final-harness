/** Node 16-compatible access to the internal ESM loader used by HMR when the vendored loader exposes no internal surface. */

import { createRequire } from 'node:module'
import type { ModuleJob } from '@deepseek-ai/cordis-plugin-loader'

/** Cached module jobs stored by the Node 16 internal ESM loader, keyed by URL and format. */
export type LegacyJobRecord = Partial<Record<string, ModuleJob>>

/** Minimal internal ESM loader surface exercised by profile reconciliation. */
export interface LegacyEsmLoader {
  readonly moduleMap: Map<string, LegacyJobRecord>
  /**
   * Import a module through the process ESM loader.
   * @param specifier - URL or specifier to load.
   * @param parentURL - importer URL used for relative and bare resolution.
   * @param attributes - import attributes (Node 16 accepts an empty object).
   * @returns the imported module namespace.
   */
  import(specifier: string, parentURL: string, attributes: Record<string, string>): Promise<unknown>
  /**
   * Resolve a specifier through the process ESM loader.
   * @param specifier - URL or specifier to resolve.
   * @param parentURL - importer URL used for relative and bare resolution.
   * @param attributes - import attributes (Node 16 accepts an empty object).
   * @returns the resolved URL and format.
   */
  resolve(specifier: string, parentURL: string, attributes: Record<string, string>): Promise<{ url: string; format?: string }>
}

interface InternalEsmModule {
  readonly esmLoader?: Partial<LegacyEsmLoader>
}

/**
 * Load the Node 16 internal ESM loader when `--expose-internals` is present.
 * @returns the internal loader surface, or undefined when unavailable.
 */
export function loadLegacyEsmLoader(): LegacyEsmLoader | undefined {
  try {
    const require = createRequire(import.meta.url)
    const internal = require('internal/process/esm_loader') as InternalEsmModule | undefined
    const loader = internal?.esmLoader
    if (loader === undefined || loader.moduleMap === undefined
      || typeof loader.import !== 'function' || typeof loader.resolve !== 'function') return undefined
    return loader as LegacyEsmLoader
  } catch {
    return undefined
  }
}
