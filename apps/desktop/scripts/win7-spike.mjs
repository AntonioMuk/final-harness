/** Probe Electron 22 (the last Windows 7 compatible release) against the built Desktop app. */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

const APP_ROOT = resolve(import.meta.dirname, '..')
const REPO_ROOT = resolve(APP_ROOT, '..', '..')
const SPIKE_ROOT = join(APP_ROOT, '.desktop-build', 'win7-spike')
const ELECTRON_VERSION = '22.3.27'

const { values } = parseArgs({
  options: {
    electron: { type: 'string' },
    timeout: { type: 'string', default: '20000' },
  },
})

async function resolveElectron() {
  if (values.electron !== undefined) {
    const directory = resolve(values.electron)
    const executable = join(directory, 'electron.exe')
    if (!existsSync(executable)) throw new Error(`Electron directory does not contain electron.exe: ${directory}`)
    return { directory, executable, source: 'argument' }
  }
  if (process.env.DSH_WIN7_ELECTRON_DIR !== undefined) {
    const directory = resolve(process.env.DSH_WIN7_ELECTRON_DIR)
    const executable = join(directory, 'electron.exe')
    if (!existsSync(executable)) throw new Error(`DSH_WIN7_ELECTRON_DIR does not contain electron.exe: ${directory}`)
    return { directory, executable, source: 'environment' }
  }
  const { downloadArtifact } = await import('@electron/get')
  const extractZip = (await import('extract-zip')).default
  const target = join(SPIKE_ROOT, 'electron')
  const executable = join(target, 'electron.exe')
  if (!existsSync(executable)) {
    const archive = await downloadArtifact({
      version: ELECTRON_VERSION,
      platform: 'win32',
      arch: 'x64',
      artifactName: 'electron',
      cacheRoot: join(SPIKE_ROOT, 'downloads'),
    })
    await rm(target, { recursive: true, force: true })
    await mkdir(target, { recursive: true })
    await extractZip(archive, { dir: target })
  }
  return { directory: target, executable, source: 'download' }
}

function run(executable, args, options = {}) {
  return new Promise((resolveResult) => {
    const child = spawn(executable, args, {
      cwd: options.cwd ?? APP_ROOT,
      env: options.env ?? process.env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
    const timer = setTimeout(() => {
      timedOut = true
      // Electron spawns helper processes; terminate the whole tree on Windows.
      spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    }, options.timeout ?? 20_000)
    child.on('error', error => {
      clearTimeout(timer)
      resolveResult({ status: null, stdout, stderr: `${stderr}${error.message}`, timedOut })
    })
    child.on('exit', (status, signal) => {
      clearTimeout(timer)
      resolveResult({ status, signal, stdout, stderr, timedOut })
    })
  })
}

function extractJson(stdout, marker) {
  const line = stdout.split(/\r?\n/).filter(value => value.startsWith(marker)).at(-1)
  if (line === undefined) return undefined
  try {
    return JSON.parse(line.slice(marker.length))
  } catch {
    return undefined
  }
}

async function main() {
  await mkdir(SPIKE_ROOT, { recursive: true })
  const electron = await resolveElectron()
  const targetMain = join(APP_ROOT, 'lib', 'main.js')
  if (!existsSync(targetMain)) throw new Error(`Built Desktop entry is missing: ${targetMain}. Run pnpm run build:desktop first.`)

  const nodeProbe = join(SPIKE_ROOT, 'probe-node.cjs')
  await writeFile(nodeProbe, `const out = {
  versions: process.versions,
  apis: {
    fetch: typeof fetch,
    structuredClone: typeof structuredClone,
    promiseWithResolvers: typeof Promise.withResolvers,
    getBuiltinModule: typeof process.getBuiltinModule,
    arrayFromAsync: typeof Array.fromAsync,
    toSorted: typeof [].toSorted,
    objectGroupBy: typeof Object.groupBy,
    mapGroupBy: typeof Map.groupBy,
    abortSignalAny: typeof AbortSignal.any,
    webSocket: typeof WebSocket,
    cryptoHash: typeof require('node:crypto').hash,
    fsGlobSync: typeof require('node:fs').globSync,
    nodeSqlite: (() => { try { require('node:sqlite'); return 'available' } catch (error) { return error.code || error.message } })(),
  },
}
console.log('SPIKE_NODE:' + JSON.stringify(out))
`)
  const nodeRun = await run(electron.executable, [nodeProbe], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    timeout: Number(values.timeout),
  })
  const nodeReport = extractJson(nodeRun.stdout, 'SPIKE_NODE:')

  const appDir = join(SPIKE_ROOT, 'probe-app')
  const userData = join(SPIKE_ROOT, 'user-data')
  await mkdir(appDir, { recursive: true })
  await rm(userData, { recursive: true, force: true })
  await mkdir(userData, { recursive: true })
  await writeFile(join(appDir, 'package.json'), JSON.stringify({
    name: 'dsh-win7-spike-probe', private: true, main: 'main.cjs', type: 'commonjs',
  }, null, 2))
  await writeFile(join(appDir, 'main.cjs'), `const { app, BrowserWindow, protocol, net } = require('electron')
const path = require('node:path')
app.setPath('userData', ${JSON.stringify(userData)})
app.commandLine.appendSwitch('disable-gpu')
app.disableHardwareAcceleration()
const electron = require('electron')
const status = value => typeof value === 'function' || (value !== undefined && value !== null)
app.whenReady().then(async () => {
  const report = {
    versions: process.versions,
    apis: {
      protocolHandle: status(protocol.handle),
      protocolRegisterBufferProtocol: status(protocol.registerBufferProtocol),
      protocolRegisterSchemesAsPrivileged: status(protocol.registerSchemesAsPrivileged),
      sharedTexture: status(electron.sharedTexture),
      utilityProcess: status(electron.utilityProcess),
      webContentsView: status(electron.WebContentsView),
      baseWindow: status(electron.BaseWindow),
      messageChannelMain: status(electron.MessageChannelMain),
      netFetch: status(net?.fetch),
      safeStorage: status(electron.safeStorage),
      appSetAppLogsPath: status(app.setAppLogsPath),
      appGetLocale: status(app.getLocale),
    },
  }
  try {
    const window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } })
    await window.loadURL('data:text/html,<html><body>probe</body></html>')
    report.userAgent = await window.webContents.executeJavaScript('navigator.userAgent')
    window.destroy()
  } catch (error) {
    report.windowError = String(error?.stack || error)
  }
  console.log('SPIKE_ELECTRON:' + JSON.stringify(report))
  app.exit(0)
})
`)
  const electronRun = await run(electron.executable, [appDir, `--user-data-dir=${userData}`], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
    timeout: Number(values.timeout),
  })
  const electronReport = extractJson(electronRun.stdout, 'SPIKE_ELECTRON:')

  const launcherDir = join(SPIKE_ROOT, 'launch-app')
  await mkdir(launcherDir, { recursive: true })
  await writeFile(join(launcherDir, 'package.json'), JSON.stringify({
    name: 'dsh-win7-spike-launcher', private: true, main: 'main.cjs', type: 'commonjs',
  }, null, 2))
  const mainElectron22 = join(APP_ROOT, 'lib', 'main-electron22.cjs')
  await writeFile(join(launcherDir, 'main.cjs'), `const { app } = require('electron')
const { pathToFileURL } = require('node:url')
app.setPath('userData', ${JSON.stringify(userData)})
app.commandLine.appendSwitch('disable-gpu')
const timer = setTimeout(() => {
  console.log('SPIKE_LAUNCH:' + JSON.stringify({ status: 'timeout', aliveAfterImport: true }))
  app.exit(124)
}, 10000)
const bootstrap = ${existsSync(mainElectron22) ? JSON.stringify(mainElectron22) : 'undefined'}
if (bootstrap !== undefined) {
  console.log('SPIKE_LAUNCH:' + JSON.stringify({ status: 'cjs-bootstrap-started' }))
  try {
    require(bootstrap)
  } catch (error) {
    clearTimeout(timer)
    console.log('SPIKE_LAUNCH:' + JSON.stringify({
      status: 'import-error',
      name: error?.name,
      message: error?.message,
      stack: String(error?.stack || '').split('\\n').slice(0, 6).join('\\n'),
    }))
    app.exit(1)
  }
} else {
  import(${JSON.stringify(pathToFileURL(targetMain).href)}).then(() => {
    clearTimeout(timer)
    console.log('SPIKE_LAUNCH:' + JSON.stringify({ status: 'imported' }))
    setTimeout(() => app.exit(0), 1000)
  }).catch(error => {
    clearTimeout(timer)
    console.log('SPIKE_LAUNCH:' + JSON.stringify({
      status: 'import-error',
      name: error?.name,
      message: error?.message,
      stack: String(error?.stack || '').split('\\n').slice(0, 6).join('\\n'),
    }))
    app.exit(1)
  })
}
`)
  const launchRun = await run(electron.executable, [launcherDir, `--user-data-dir=${userData}`], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined },
    timeout: Number(values.timeout) + 15_000,
  })
  const launchReport = extractJson(launchRun.stdout, 'SPIKE_LAUNCH:') ?? {
    status: 'no-result',
    exitCode: launchRun.status,
    timedOut: launchRun.timedOut,
    stdout: launchRun.stdout.slice(-4000),
    stderr: launchRun.stderr.slice(-4000),
  }
  if (launchRun.stderr.trim() !== '' || launchRun.status !== 0) {
    launchReport.stdoutTail = launchRun.stdout.slice(-4000)
    launchReport.stderrTail = launchRun.stderr.slice(-4000)
    launchReport.exitCode = launchRun.status
    launchReport.timedOut = launchRun.timedOut
  }

  const rootManifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  const report = {
    generatedAt: new Date().toISOString(),
    electronRequested: ELECTRON_VERSION,
    electronSource: electron.source,
    electronDirectory: electron.directory,
    rootNodeEngine: rootManifest.engines?.node,
    nodeProbe: nodeReport ?? { error: 'probe produced no output', exitCode: nodeRun.status, stderr: nodeRun.stderr.slice(-2000) },
    electronProbe: electronReport ?? { error: 'probe produced no output', exitCode: electronRun.status, stderr: electronRun.stderr.slice(-2000) },
    existingDesktopMainImport: launchReport,
  }
  const reportPath = join(SPIKE_ROOT, 'report.json')
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
  console.log(JSON.stringify(report, null, 2))
  console.log(`Win7 compatibility spike report: ${reportPath}`)
}

await main()
