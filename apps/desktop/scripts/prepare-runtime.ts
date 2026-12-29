/** Prepare Desktop resources and publish their versions after every preparation stage succeeds. */

import { execFileSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { downloadArtifact } from '@electron/get'
import extractZip from 'extract-zip'
import { readPrimaryRuntime } from '../../../packages/skill/tool-workspace-dependencies/src/index.ts'
import { desktopTargetPlatform, preparedElectronExecutable, resolveDesktopBuildTarget, resolveDesktopTargetBuildPaths } from './desktop-build-paths.mjs'
import { packagingStep } from './packaging-step.mjs'
import { preparePrimaryRuntime } from './prepare-primary-runtime.ts'
import { prepareDesktopCli } from './prepare-cli.ts'
import { prepareCommandLink } from './prepare-command-link.ts'

const BUILD_PATHS = resolveDesktopTargetBuildPaths()
const RUNTIME_ROOT = BUILD_PATHS.runtime

type DesktopTarget = ReturnType<typeof desktopTargetPlatform>

/** Extract the target Electron distribution and return its embedded Node version. */
async function prepareElectron({ platform, arch }: DesktopTarget): Promise<string> {
  const require = createRequire(import.meta.url)
  const win7 = process.env.DSH_DESKTOP_WIN7 === '1'
  const { version: workspaceVersion } = require('electron/package.json') as { version: string }
  const version = win7 ? '22.3.27' : workspaceVersion
  const cached = win7 ? join(import.meta.dirname, '..', '.desktop-build', 'win7-electron22', 'dist') : undefined
  if (cached !== undefined && existsSync(join(cached, platform === 'win32' ? 'electron.exe' : 'electron'))) {
    rmSync(BUILD_PATHS.electron, { recursive: true, force: true })
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'extract:electron', async () => {
      cpSync(cached, BUILD_PATHS.electron, { recursive: true })
    })
  } else {
    const archive = await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'download:electron',
      () => downloadArtifact({ version, platform, arch, artifactName: 'electron', cacheRoot: BUILD_PATHS.downloads }))
    rmSync(BUILD_PATHS.electron, { recursive: true, force: true })
    await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'extract:electron', () => extractZip(archive, { dir: BUILD_PATHS.electron }))
  }
  const executable = preparedElectronExecutable(BUILD_PATHS.electron, platform)
  // A Windows host may not run the target CPU. The workspace Electron is the same release and embeds the same Node.
  // A Win7 build extracts its own Electron 22 runtime, which this build host can probe directly.
  const probe = platform === 'win32' && !win7 ? require('electron') as string : executable
  return execFileSync(probe, ['-p', 'process.versions.node'], {
    encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  }).trim()
}

function prepareCli({ platform, arch }: DesktopTarget): void {
  cpSync(join(import.meta.dirname, 'node-bin'), join(RUNTIME_ROOT, 'bin'), { recursive: true })
  chmodSync(join(RUNTIME_ROOT, 'bin', 'node'), 0o755)
  const cli = join(RUNTIME_ROOT, 'cli')
  prepareDesktopCli(cli, platform)
  if (platform === 'darwin') {
    const minimumVersion = execFileSync('/usr/libexec/PlistBuddy', [
      '-c', 'Print LSMinimumSystemVersion', join(BUILD_PATHS.electron, 'Electron.app', 'Contents', 'Info.plist'),
    ], { encoding: 'utf8' }).trim()
    prepareCommandLink(cli, arch, minimumVersion)
  }
  cpSync(join(import.meta.dirname, '..', 'lib', 'command-manager-entry.js'), join(cli, 'command-manager.js'))
  cpSync(join(import.meta.dirname, 'command-path.ps1'), join(cli, 'command-path.ps1'))
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'defer-primary-runtime-smoke': { type: 'boolean', default: false } } })
  const target = desktopTargetPlatform(resolveDesktopBuildTarget())
  const win7 = process.env.DSH_DESKTOP_WIN7 === '1'
  rmSync(RUNTIME_ROOT, { recursive: true, force: true })
  mkdirSync(RUNTIME_ROOT, { recursive: true })
  const preparePrimary = () => packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'prepare:primary-runtime',
    () => preparePrimaryRuntime({ deferSmoke: values['defer-primary-runtime-smoke'] }))
  let nodeVersion: string
  let pnpm: string
  if (win7) {
    nodeVersion = await prepareElectron(target)
    const primaryRoot = join(RUNTIME_ROOT, 'primary-runtime')
    mkdirSync(primaryRoot, { recursive: true })
    const desktopVersion = (JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { version: string }).version
    // Win7 skips the Python/Node payload download, but prepare-dsh drives its production install through this pnpm copy.
    // The Win7 Electron 22 runtime embeds Node 16, so package operations ship the Node 16-compatible pnpm 8 package.
    const pnpmManifest = createRequire(import.meta.url).resolve('pnpm-win7')
    pnpm = (JSON.parse(readFileSync(pnpmManifest, 'utf8')) as { version: string }).version
    const pnpmDir = join(primaryRoot, 'dependencies', 'pnpm')
    cpSync(dirname(pnpmManifest), pnpmDir, { recursive: true, dereference: true })
    const pnpmEntry = join(pnpmDir, 'bin', 'pnpm.mjs')
    if (!existsSync(pnpmEntry)) {
      writeFileSync(pnpmEntry, "#!/usr/bin/env node\nimport { createRequire } from 'node:module'\ncreateRequire(import.meta.url)('./pnpm.cjs')\n")
    }
    writeFileSync(join(primaryRoot, 'runtime.json'), `${JSON.stringify({
      desktopVersion, platform: target.platform, arch: target.arch,
      python: '3.8.10', node: '16.20.2', pnpm, pythonPackages: {},
    }, undefined, 2)}\n`)
  } else if (target.platform === 'win32') {
    const [electron, primary] = await Promise.allSettled([prepareElectron(target), preparePrimary()])
    if (electron.status === 'rejected') throw electron.reason
    if (primary.status === 'rejected') throw primary.reason
    nodeVersion = electron.value
    const runtime = await readPrimaryRuntime(join(RUNTIME_ROOT, 'primary-runtime'))
    if (runtime.pnpm === undefined) throw new Error('desktop runtime: primary-runtime manifest has no pnpm version')
    pnpm = runtime.pnpm
  } else {
    nodeVersion = await prepareElectron(target)
    await preparePrimary()
    const runtime = await readPrimaryRuntime(join(RUNTIME_ROOT, 'primary-runtime'))
    if (runtime.pnpm === undefined) throw new Error('desktop runtime: primary-runtime manifest has no pnpm version')
    pnpm = runtime.pnpm
  }
  await packagingStep(process.env.DSH_DESKTOP_PACKAGING_RUN_DIR, 'prepare:cli', async () => { prepareCli(target) })
  writeFileSync(join(RUNTIME_ROOT, 'versions.json'), `${JSON.stringify({
    schemaVersion: 1,
    node: nodeVersion,
    pnpm,
  }, undefined, 2)}\n`)
}

await main()
