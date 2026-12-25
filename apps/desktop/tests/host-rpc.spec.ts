import { describe, expect, it, vi } from 'vitest'
import { connectDesktopHost } from '../src/host-rpc.ts'

function responder(values: Record<string, unknown>) {
  return vi.fn(async (input: string, init?: RequestInit) => {
    const method = new URL(input).pathname.slice('/api/'.length)
    if (!(method in values)) return new Response(null, { status: 404 })
    const request = JSON.parse(String(init?.body)) as { rpcId: string }
    return Response.json({ type: 'server-response', rpcId: request.rpcId, result: { ok: true, value: values[method] } })
  })
}

describe('desktop Host RPC client', () => {
  it('reads locale and theme preferences from Host settings', async () => {
    const send = responder({ 'settings/describe': { namespaces: [
      { ns: 'locale', value: { preference: 'zh-CN' } },
      { ns: 'ui-theme', value: { preference: 'dark' } },
    ] } })
    const client = connectDesktopHost('http://127.0.0.1:3080/', 'dsh-desktop-session=test', send)
    await expect(client.preferences()).resolves.toEqual({ localePreference: 'zh-CN', themePreference: 'dark' })
    await expect(client.localePreference()).resolves.toBe('zh-CN')
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0]?.[1]).toMatchObject({
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'dsh-desktop-session=test' },
    })
  })

  it('defaults missing theme preference and rejects malformed locale settings', async () => {
    const client = connectDesktopHost('http://127.0.0.1:3080/', 'cookie', responder({ 'settings/describe': { namespaces: [] } }))
    await expect(client.preferences()).rejects.toThrow('invalid locale preference')
    const noTheme = connectDesktopHost('http://127.0.0.1:3080/', 'cookie', responder({ 'settings/describe': { namespaces: [
      { ns: 'locale', value: { preference: 'en' } }, { ns: 'ui-theme' },
    ] } }))
    await expect(noTheme.preferences()).resolves.toEqual({ localePreference: 'en', themePreference: 'system' })
  })

  it('forwards analytics policy and reports through the owned Host', async () => {
    const send = responder({ 'productAnalytics/enabled': true, 'productAnalytics/report': null })
    const client = connectDesktopHost('http://127.0.0.1:3080/', 'cookie', send)
    await expect(client.analyticsEnabled()).resolves.toBe(true)
    await expect(client.report({ eventName: 'desktop_app_launch', timestamp: 1, attributes: {} })).resolves.toBeUndefined()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('reports failed HTTP and malformed envelope responses', async () => {
    const missing = connectDesktopHost('http://127.0.0.1:3080/', 'cookie', responder({}))
    await expect(missing.analyticsEnabled()).rejects.toThrow('Web request failed')
    const malformed = connectDesktopHost('http://127.0.0.1:3080/', 'cookie', vi.fn(async () => Response.json({})))
    await expect(malformed.analyticsEnabled()).rejects.toThrow('Web RPC failed')
    const invalidPolicy = connectDesktopHost('http://127.0.0.1:3080/', 'cookie', responder({ 'productAnalytics/enabled': 'yes' }))
    await expect(invalidPolicy.analyticsEnabled()).rejects.toThrow('invalid collection policy')
  })
})
