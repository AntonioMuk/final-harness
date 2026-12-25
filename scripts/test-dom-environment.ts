/** Initial resize delivery from jsdom's modeled offsets; geometry/timing suites supply their own observers. */
import { afterAll, beforeEach } from 'vitest'

class TestCSS {
  /** CSS anchor positioning is the layout default for jsdom; fallback suites force their own path. */
  static supports(property: string, value?: string): boolean {
    const name = value === undefined ? property.split(':')[0]?.trim() : property
    return name === 'anchor-name' || name === '-webkit-backdrop-filter' || name === 'overflow-anchor'
  }

  static escape(value: string): string {
    return value.replace(/[^a-zA-Z0-9_\u00a0-\uffff-]/g, character => `\\${character}`)
  }
}

const cssTarget: object = typeof window === 'undefined' ? globalThis : window
const originalCss = Object.getOwnPropertyDescriptor(cssTarget, 'CSS')
let installedCss = false

const original = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
let installed = false

class TestResizeObserver implements ResizeObserver {
  private readonly targets = new Set<Element>()

  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element): void {
    if (this.targets.has(target)) return
    this.targets.add(target)
    const width = target instanceof HTMLElement ? target.offsetWidth : 0
    const height = target instanceof HTMLElement ? target.offsetHeight : 0
    const size = [{ inlineSize: width, blockSize: height }]
    this.callback([{
      target, contentRect: new DOMRectReadOnly(0, 0, width, height),
      borderBoxSize: size, contentBoxSize: size, devicePixelContentBoxSize: size,
    }], this)
  }

  unobserve(target: Element): void { this.targets.delete(target) }

  disconnect(): void { this.targets.clear() }
}

beforeEach(() => {
  if (typeof document !== 'undefined' && typeof ResizeObserver === 'undefined') {
    // Establish the per-environment default, so vi.unstubAllGlobals restores it.
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: TestResizeObserver })
    installed = true
  }
  if (typeof document !== 'undefined'
    && (typeof CSS === 'undefined' || typeof CSS.supports !== 'function' || !CSS.supports('anchor-name: --dsh-probe'))) {
    // jsdom binds `CSS` on its window; redefine it there so module-level lookups see the stub.
    Object.defineProperty(cssTarget, 'CSS', { configurable: true, writable: true, value: TestCSS })
    installedCss = true
  }
})

afterAll(() => {
  if (installedCss) {
    if (originalCss === undefined) Reflect.deleteProperty(cssTarget, 'CSS')
    else Object.defineProperty(cssTarget, 'CSS', originalCss)
  }
  if (!installed) return
  if (original === undefined) Reflect.deleteProperty(globalThis, 'ResizeObserver')
  else Object.defineProperty(globalThis, 'ResizeObserver', original)
})
