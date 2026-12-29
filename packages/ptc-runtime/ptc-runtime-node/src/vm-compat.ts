/** Node 16 / Electron 22 fallbacks for VM dynamic imports and module resolution. */
import { readFileSync } from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import * as nodeModule from 'node:module'
import type { ResolveFnOutput } from 'node:module'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as vm from 'node:vm'

interface VmConstants {
  USE_MAIN_CONTEXT_DEFAULT_LOADER?: number
}

type RegisterHooksFunction = typeof nodeModule.registerHooks

const nativeConstants = Reflect.get(vm, 'constants') as VmConstants | undefined
const nativeDefaultLoader = nativeConstants?.USE_MAIN_CONTEXT_DEFAULT_LOADER

function syntheticNamespaceModule(namespace: object): vm.Module {
  const names = Object.keys(namespace)
  const synthetic = new vm.SyntheticModule(names, function () {
    for (const name of names) this.setExport(name, Reflect.get(namespace, name))
  })
  return synthetic
}

function resolveMainImport(specifier: string, filename: string | undefined): string {
  if (isBuiltin(specifier)) return specifier.startsWith('node:') ? specifier : `node:${specifier}`
  if (specifier.startsWith('file:')) return specifier
  if (specifier.startsWith('./') || specifier.startsWith('../') || specifier.startsWith('.\\') || specifier.startsWith('..\\')
    || specifier.startsWith('/') || isAbsolute(specifier)) {
    const base = filename ?? resolve(process.cwd(), 'ptc-program.js')
    return pathToFileURL(resolve(dirname(base), specifier)).href
  }
  const parent = filename ?? join(process.cwd(), 'ptc-program.js')
  try {
    return pathToFileURL(createRequire(parent).resolve(specifier)).href
  } catch (_error) {
    // Fall back to the runner module's own resolution for packages outside the program directory.
    return specifier
  }
}

async function importFromMain(specifier: string, filename: string | undefined): Promise<vm.Module> {
  const namespace = await import(resolveMainImport(specifier, filename)) as object
  const module = syntheticNamespaceModule(namespace)
  await module.link(() => { throw new Error('synthetic module has no dependencies') })
  await module.evaluate()
  return module
}

/**
 * Return the runtime's main-context default loader, or a Node 16 callback with equivalent behavior.
 * @param filename - Absolute program filename used to resolve relative and bare specifiers.
 * @returns The native loader constant when available, otherwise an import callback.
 */
export function defaultImportModuleDynamically<T>(filename?: string): vm.DynamicModuleLoader<T> | number {
  if (nativeDefaultLoader !== undefined) return nativeDefaultLoader
  return (specifier: string) => importFromMain(specifier, filename)
}

function readPackageType(manifest: string): unknown {
  try {
    return (JSON.parse(readFileSync(manifest, 'utf8')) as { type?: unknown }).type
  } catch (_error) {
    // Missing or unreadable manifests fall through to the parent directory.
    return undefined
  }
}

function packageTypeIsModule(path: string): boolean {
  let directory = dirname(path)
  for (;;) {
    const type = readPackageType(join(directory, 'package.json'))
    if (type !== undefined) return type === 'module'
    const parent = dirname(directory)
    if (parent === directory) return false
    directory = parent
  }
}

function moduleFormat(path: string): ResolveFnOutput['format'] {
  const extension = extname(path).toLowerCase()
  if (extension === '.mjs') return 'module'
  if (extension === '.cjs') return 'commonjs'
  if (extension === '.json') return 'json'
  if (extension === '.node') return 'addon'
  if (extension === '.wasm') return 'wasm'
  return packageTypeIsModule(path) ? 'module' : 'commonjs'
}

function resolveImportFallback(specifier: string, parentURL: string): ResolveFnOutput {
  if (isBuiltin(specifier)) return { url: specifier.startsWith('node:') ? specifier : `node:${specifier}` }
  const resolved = createRequire(parentURL).resolve(specifier)
  const url = pathToFileURL(resolved).href
  return { url, format: moduleFormat(resolved) }
}

/**
 * Resolve one import specifier with Node's active conditions, or a Node 16 resolver fallback.
 * @param specifier - Specifier requested by a program or module.
 * @param parentURL - Importing module URL.
 * @returns The resolved URL and format hint when available.
 */
export function resolveImportModule(specifier: string, parentURL: string): ResolveFnOutput {
  const registerHooks = Reflect.get(nodeModule, 'registerHooks') as RegisterHooksFunction | undefined
  if (typeof registerHooks !== 'function') return resolveImportFallback(specifier, parentURL)
  const marker = 'dsh-ptc:resolve'
  let format: ResolveFnOutput['format']
  const hooks = registerHooks({
    resolve(request, context, nextResolve) {
      if (request !== marker) return nextResolve(request, context)
      const resolved = nextResolve(specifier, { ...context, parentURL })
      format = resolved.format
      return resolved
    },
  })
  try { return { url: import.meta.resolve(marker), format } }
  finally { hooks.deregister() }
}
