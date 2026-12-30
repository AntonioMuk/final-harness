import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { materializeRuntimeResolution } from '../src/profile-resolution/materialized.ts'
import type { RuntimeResolution } from '../src/profile.ts'

const roots: string[] = []

function tempRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-materialized-')))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('materialized runtime resolution', () => {
  it('links a linked plugin peer dependency to the runtime package and removes it with the root', () => {
    const root = tempRoot()
    const profilesDir = join(root, 'profiles')
    const profileDir = join(profilesDir, 'desktop')
    mkdirSync(profileDir, { recursive: true })
    const linkedRoot = join(root, 'my-plugin')
    mkdirSync(linkedRoot, { recursive: true })
    writeFileSync(join(linkedRoot, 'package.json'), JSON.stringify({
      name: 'dsh-my-plugin',
      version: '1.0.0',
      peerDependencies: { '@deepseek-ai/schemastery': '*' },
    }))
    const schemaDir = join(root, 'runtime', 'schemastery')
    mkdirSync(schemaDir, { recursive: true })
    writeFileSync(join(schemaDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/schemastery', version: '1.0.0' }))

    const base: RuntimeResolution = {
      profilesDir,
      profileDir,
      localPackageNames: [],
      entries: [{
        name: '@deepseek-ai/schemastery',
        packageDir: schemaDir,
        version: '1.0.0',
        declarer: join(root, 'runtime', 'package.json'),
        scope: 'installation',
      }],
      linkedRoots: [{ name: 'dsh-my-plugin', realPath: linkedRoot }],
      bundlePlugins: [],
    }

    materializeRuntimeResolution(base)
    const peerLink = join(linkedRoot, 'node_modules', '@deepseek-ai', 'schemastery')
    expect(existsSync(join(peerLink, 'package.json'))).toBe(true)
    expect(readFileSync(join(peerLink, 'package.json'), 'utf8')).toContain('@deepseek-ai/schemastery')

    materializeRuntimeResolution({ ...base, linkedRoots: [] })
    expect(existsSync(peerLink)).toBe(false)
  })

  it('leaves a peer package installed inside the linked plugin untouched', () => {
    const root = tempRoot()
    const profilesDir = join(root, 'profiles')
    const profileDir = join(profilesDir, 'desktop')
    mkdirSync(profileDir, { recursive: true })
    const linkedRoot = join(root, 'my-plugin')
    const ownPeer = join(linkedRoot, 'node_modules', '@deepseek-ai', 'schemastery')
    mkdirSync(ownPeer, { recursive: true })
    writeFileSync(join(ownPeer, 'package.json'), JSON.stringify({ name: '@deepseek-ai/schemastery', version: '0.0.1' }))
    writeFileSync(join(linkedRoot, 'package.json'), JSON.stringify({
      name: 'dsh-my-plugin',
      version: '1.0.0',
      peerDependencies: { '@deepseek-ai/schemastery': '*' },
    }))
    const runtimePeer = join(root, 'runtime', 'schemastery')
    mkdirSync(runtimePeer, { recursive: true })
    writeFileSync(join(runtimePeer, 'package.json'), JSON.stringify({ name: '@deepseek-ai/schemastery', version: '1.0.0' }))

    materializeRuntimeResolution({
      profilesDir,
      profileDir,
      localPackageNames: [],
      entries: [{
        name: '@deepseek-ai/schemastery',
        packageDir: runtimePeer,
        version: '1.0.0',
        declarer: join(root, 'runtime', 'package.json'),
        scope: 'installation',
      }],
      linkedRoots: [{ name: 'dsh-my-plugin', realPath: linkedRoot }],
      bundlePlugins: [],
    })

    expect(readFileSync(join(ownPeer, 'package.json'), 'utf8')).toContain('0.0.1')
  })
})
