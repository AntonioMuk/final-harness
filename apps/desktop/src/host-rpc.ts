/** Authenticated Host RPC helpers for Desktop analytics and startup appearance preferences. */

import { randomUUID } from 'node:crypto'
import type { ProductEvent } from '@deepseek-ai/dsh-client-product-analytics/types'

/** Shell appearance preferences stored in Host settings. */
export interface HostPreferences {
  readonly localePreference: string | null
  readonly themePreference: 'light' | 'dark' | 'system'
}

/** Authenticated unary operations the Desktop shell reads from its owned Host. */
export interface DesktopHostClient {
  /** @returns Whether the Host currently collects Desktop product analytics. */
  analyticsEnabled(): Promise<boolean>
  /** @param event - Desktop-owned product event without credential fields. */
  report(event: ProductEvent): Promise<void>
  /** @returns Localized appearance preferences from Host settings. */
  preferences(): Promise<HostPreferences>
  /** @returns Stored locale preference, or null when the Host uses automatic language selection. */
  localePreference(): Promise<string | null>
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function localePreferenceOf(namespaces: unknown[]): string | null {
  const locale: unknown = namespaces.find(item => record(item) && item.ns === 'locale')
  if (!record(locale) || !record(locale.value)
    || (locale.value.preference !== undefined && typeof locale.value.preference !== 'string')) {
    throw /* plain-error: Host settings returned an unreadable locale preference. */ new Error('desktop settings: invalid locale preference')
  }
  return locale.value.preference ?? null
}

function themePreferenceOf(namespaces: unknown[]): HostPreferences['themePreference'] {
  const theme = namespaces.find(item => record(item) && item.ns === 'ui-theme')
  if (theme === undefined) return 'system'
  const preference = record(theme) && record(theme.value) ? theme.value.preference : undefined
  if (preference === 'light' || preference === 'dark' || preference === 'system') return preference
  console.warn('desktop appearance: invalid Host theme preference; using system appearance')
  return 'system'
}

/**
 * Connect the main process to the owned Desktop Host over its private authentication cookie.
 * @param hostUrl - URL of the running Desktop Host; only its origin is used.
 * @param cookie - Desktop-private authentication header for this owned Host.
 * @param send - HTTP client for Host requests.
 * @returns preferences and analytics operations over standard RPC.
 */
export function connectDesktopHost(
  hostUrl: string,
  cookie: string,
  send: (input: string, init?: RequestInit) => Promise<Response> = fetch,
): DesktopHostClient {
  const origin = new URL(hostUrl).origin
  const invoke = async (
    request: { namespace: string; method: string; args: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<unknown> => {
    const rpcId = randomUUID()
    const method = `${request.namespace}/${request.method}`
    const response = await send(new URL(`/api/${method}`, origin).href, {
      method: 'POST', redirect: 'error', ...(signal === undefined ? {} : { signal }),
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args: request.args } }),
    })
    if (!response.ok) throw /* plain-error: Owned Host rejected the private RPC request. */ new Error('desktop host: Web request failed')
    const envelope: unknown = await response.json()
    if (!record(envelope) || envelope.type !== 'server-response' || envelope.rpcId !== rpcId
      || !record(envelope.result) || envelope.result.ok !== true) {
      throw /* plain-error: Owned Host returned a malformed RPC envelope. */ new Error('desktop host: Web RPC failed')
    }
    return envelope.result.value
  }
  const settingsNamespaces = async (): Promise<unknown[]> => {
    const described = await invoke({ namespace: 'settings', method: 'describe', args: {} })
    if (!record(described) || !Array.isArray(described.namespaces)) {
      throw /* plain-error: Host settings omitted its namespace list. */ new Error('desktop settings: missing settings namespaces')
    }
    return described.namespaces
  }
  return {
    async analyticsEnabled() {
      const enabled = await invoke({ namespace: 'productAnalytics', method: 'enabled', args: {} }, AbortSignal.timeout(1000))
      if (typeof enabled !== 'boolean') throw /* plain-error: Host analytics policy is not a boolean. */ new Error('desktop analytics: invalid collection policy')
      return enabled
    },
    async report(event) {
      await invoke({ namespace: 'productAnalytics', method: 'report', args: { event } }, AbortSignal.timeout(1000))
    },
    async preferences() {
      const namespaces = await settingsNamespaces()
      return { localePreference: localePreferenceOf(namespaces), themePreference: themePreferenceOf(namespaces) }
    },
    async localePreference() {
      return localePreferenceOf(await settingsNamespaces())
    },
  }
}
