import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { Rolldown, type UserConfig } from 'tsdown'
import { clientBundle } from '../tsdown.client.ts'

const require = createRequire(import.meta.url)
const workerSpecifier = 'pdfjs-dist/build/pdf.worker.min.mjs?raw'
const workerModule = '\0dsh-pdf-worker.mjs'
const polyfillsSpecifier = '/apps/web/public/polyfills.js?raw'
const polyfillsModule = '\0dsh-web-polyfills-source'
/** PDF.js viewer Autolinker pattern, which uses RegExp `v`-mode set subtraction unsupported before Chromium 112. */
const pdfViewerAutolinkRegex = String.raw`/\b(?:https?:\/\/|mailto:|www\.)(?:[\S--[\p{P}<>]]|\/|[\S--[\[\]]]+[\S--[\p{P}<>]])+|(?=\p{L})[\S--[@\p{Ps}\p{Pe}<>]]{1,64}@([\S--[[\p{P}--\-]<>]]{1,63}(?:\.[\S--[[\p{P}--\-]<>]]{1,63})+)/gv`
const pdfViewerLegacyAutolinkRegex = String.raw`/\b(?:https?:\/\/|mailto:|www\.)(?:[^\s\p{P}<>]|\/|[^\s\[\]]+[^\s\p{P}<>])+|(?=\p{L})[^\s@\p{Ps}\p{Pe}<>]{1,64}@((?:[^\s<>\p{P}]|-){1,63}(?:\.(?:[^\s<>\p{P}]|-){1,63})+)/gu`
/** PDF.js layer dimensions, which use the CSS `round()` function unsupported before Chromium 125. */
const pdfRoundWidth = 'round(down, var(--total-scale-factor) * ${pageWidth}px, var(--scale-round-x))'
const pdfRoundHeight = 'round(down, var(--total-scale-factor) * ${pageHeight}px, var(--scale-round-y))'
const pdfCalcWidth = 'calc(var(--total-scale-factor) * ${pageWidth}px)'
const pdfCalcHeight = 'calc(var(--total-scale-factor) * ${pageHeight}px)'

/** FortuneSheet omits its repository license from the npm payload. */
function excelLicenseBanner(): string {
  const fortune = readFileSync(join(import.meta.dirname, 'licenses/FortuneSheet.txt'), 'utf8')
  const excel = readFileSync(join(dirname(require.resolve('exceljs/package.json')), 'LICENSE'), 'utf8')
  const xml = readFileSync(join(dirname(dirname(require.resolve('fast-xml-parser'))), 'LICENSE'), 'utf8')
  const csv = readFileSync(join(dirname(require.resolve('papaparse/package.json')), 'LICENSE'), 'utf8')
  const zip = readFileSync(join(dirname(require.resolve('fflate/package.json')), 'LICENSE'), 'utf8')
  const xlsRoot = dirname(require.resolve('xlsx'))
  const xls = readdirSync(xlsRoot).filter(name => /^(LICENSE|NOTICE)(\.|$)/u.test(name)).sort()
    .map(name => readFileSync(join(xlsRoot, name), 'utf8')).join('\n')
  return ['//! Bundled spreadsheet license notices', ...`${fortune}\n${excel}\n${xml}\n${csv}\n${zip}\n${xls}`.trimEnd().split('\n').map(line => `// ${line}`)].join('\n')
}

/** License files for PDF.js and the data embedded beside its runtime. */
function pdfLicenseFiles(root: string): string[] {
  return ['LICENSE', ...['cmaps', 'standard_fonts', 'wasm'].flatMap(directory =>
    readdirSync(join(root, directory)).filter(name => name.startsWith('LICENSE')).sort()
      .map(name => `${directory}/${name}`),
  )]
}

/** Keep every bundled PDF.js license visible in the published client artifact. */
function pdfLicenseBanner(): string {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const notice = pdfLicenseFiles(root).map(name =>
    `${name}\n\n${readFileSync(join(root, name), 'utf8').trimEnd()}`,
  ).join('\n\n')
  return ['//! Bundled PDF.js license notices', ...notice.split('\n').map(line => `// ${line}`)].join('\n')
}

/** Keep font mappings and image decoders in the same artifact as their PDF.js runtime. */
function pdfAssets(): string {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  return JSON.stringify(Object.fromEntries([
    ['cMapUrl', 'cmaps'], ['standardFontDataUrl', 'standard_fonts'], ['wasmUrl', 'wasm'],
  ].map(([kind, directory]) => [kind, Object.fromEntries(
    readdirSync(join(root, directory!)).filter(name => !name.startsWith('LICENSE')).sort()
      .map(name => [name, readFileSync(join(root, directory!, name)).toString('base64')]),
  )])))
}

/** The dynamic client factory has no module URL from which to resolve a Worker file. */
const pdfWorker: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-pdf-worker-source',
  resolveId(source) {
    if (source === workerSpecifier) return workerModule
    if (source.replace(/\\/g, '/').endsWith(polyfillsSpecifier)) return polyfillsModule
    return null
  },
  load(id) {
    if (id === polyfillsModule) {
      const path = join(import.meta.dirname, '../../../apps/web/public/polyfills.js')
      this.addWatchFile(path)
      return `export default ${JSON.stringify(readFileSync(path, 'utf8'))};`
    }
    if (id !== workerModule) return null
    const path = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs')
    this.addWatchFile(path)
    return `export default ${JSON.stringify(readFileSync(path, 'utf8'))};`
  },
}]

/** Rewrite PDF.js syntax that older Chromium kernels cannot parse or size with. */
const pdfViewerLegacyRegex: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-pdf-viewer-legacy-regex',
  transform(code, id) {
    const path = id.replace(/\\/g, '/')
    if (path.endsWith('/pdfjs-dist/web/pdf_viewer.mjs')) {
      if (!code.includes(pdfViewerAutolinkRegex)) {
        throw new Error('pdf.js viewer Autolinker regex changed; update the legacy regex rewrite')
      }
      return { code: code.replace(pdfViewerAutolinkRegex, () => pdfViewerLegacyAutolinkRegex), map: null }
    }
    if (path.endsWith('/pdfjs-dist/build/pdf.mjs')) {
      if (!code.includes(pdfRoundWidth) || !code.includes(pdfRoundHeight)) {
        throw new Error('pdf.js layer dimension styles changed; update the legacy CSS rewrite')
      }
      return {
        code: code.replace(pdfRoundWidth, () => pdfCalcWidth).replace(pdfRoundHeight, () => pdfCalcHeight),
        map: null,
      }
    }
    return null
  },
}]

/** Embed a self-contained browser parser without giving it a loader-module dependency. */
const excelWorker: NonNullable<UserConfig['plugins']> = [{
  name: 'dsh-excel-worker-source',
  resolveId(source) { return source === './worker.ts?raw' ? '\0dsh-excel-worker-source' : null },
  async load(id) {
    if (id !== '\0dsh-excel-worker-source') return null
    const parent = this
    const worker = await Rolldown.rolldown({
      input: join(import.meta.dirname, 'src/client/excel/worker.ts'), platform: 'browser',
      resolve: { mainFields: ['browser', 'module', 'main'], aliasFields: [['browser']] },
      transform: { define: { 'process.env.NODE_ENV': JSON.stringify('production') } },
      plugins: [{
        name: 'dsh-excel-worker-dependencies',
        async resolveId(source, importer) {
          // The outer build's license analysis must also see imports embedded in Worker text.
          if (importer?.startsWith(join(import.meta.dirname, 'src')) && !source.startsWith('.')) await parent.resolve(source, importer)
          return null
        },
      }],
    })
    try {
      const result = await worker.generate({ format: 'iife', minify: true })
      const chunk = result.output[0]
      if (chunk?.type !== 'chunk') throw new Error('Excel parser did not emit a JavaScript chunk')
      for (const path of Object.keys(chunk.modules)) this.addWatchFile(path)
      return `export default ${JSON.stringify(chunk.code)};`
    } finally { await worker.close() }
  },
}]

export default (options: Parameters<ReturnType<typeof clientBundle>>[0]): UserConfig[] => {
  const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'], {
    clientBanner: (fileName) => {
      if (fileName.endsWith('client.pdf.js')) return pdfLicenseBanner()
      if (fileName.endsWith('client.excel.js')) return excelLicenseBanner()
      return undefined
    },
  })
  return bundle(options).map(config =>
    config.name?.endsWith('/client') === true ? {
      ...config,
      inputOptions: {
        ...config.inputOptions,
        resolve: { ...config.inputOptions?.resolve, mainFields: ['browser', 'module', 'main'], aliasFields: [['browser']] },
      },
      plugins: [config.plugins, pdfWorker, pdfViewerLegacyRegex, excelWorker],
      define: { ...config.define, __DSH_PDFJS_ASSETS__: pdfAssets() },
    } : config,
  )
}
