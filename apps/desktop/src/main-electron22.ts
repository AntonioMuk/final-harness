/** Electron 22 CJS bootstrap: legacy Electron main cannot load an ESM entrypoint directly. */

import { app, protocol } from 'electron'

interface GlobalWithSchemeFlag {
  __DSH_DESKTOP_SCHEME_REGISTERED__?: boolean
}

protocol.registerSchemesAsPrivileged([{
  scheme: 'dsh-app',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    codeCache: true,
  },
}])
;(globalThis as GlobalWithSchemeFlag).__DSH_DESKTOP_SCHEME_REGISTERED__ = true

const mainModule = './main.js'
void import(mainModule).catch((error: unknown) => {
  console.error(error)
  app.exit(1)
})
