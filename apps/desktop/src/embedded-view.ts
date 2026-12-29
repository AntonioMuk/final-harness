/** Electron 22-compatible embedded document views over BrowserView and newer WebContentsView. */
import {
  BrowserView, WebContentsView, type Rectangle, type View, type WebContents, type WebPreferences,
} from 'electron'

/** Native owner of an embedded document view. */
export interface EmbeddedViewOwner {
  isDestroyed(): boolean
  readonly contentView?: Pick<View, 'addChildView' | 'removeChildView'>
  addBrowserView?(view: BrowserView): void
  removeBrowserView?(view: BrowserView): void
}

/** Embedded document view surface shared by in-window dialogs and Platform pages. */
export interface EmbeddedView {
  readonly webContents: WebContents
  /** Attach the view to its owner, clipped to bounds set before or after attachment. */
  attach(): void
  /** Detach the view from its owner without closing its web contents. */
  detach(): void
  setBounds(bounds: Rectangle): void
  setVisible(visible: boolean): void
  setBackgroundColor(color: string): void
}

/**
 * Create one view attached through WebContentsView on Electron 30+, or BrowserView on Electron 22.
 * @param owner - Native window that will host the view.
 * @param webPreferences - Isolated document preferences.
 * @returns Embedded view adapter; attach before expecting the view on screen.
 */
export function createEmbeddedView(owner: EmbeddedViewOwner, webPreferences: WebPreferences): EmbeddedView {
  const contentView = owner.contentView
  if (contentView !== undefined) {
    const view = new WebContentsView({ webPreferences })
    const contents = view.webContents
    let attached = false
    let bounds: Rectangle | undefined
    return {
      webContents: contents,
      attach() {
        if (attached || owner.isDestroyed()) return
        attached = true
        contentView.addChildView(view)
        if (bounds !== undefined) view.setBounds(bounds)
      },
      detach() {
        if (!attached) return
        attached = false
        if (!owner.isDestroyed()) contentView.removeChildView(view)
      },
      setBounds(next) {
        bounds = next
        if (attached && !contents.isDestroyed()) view.setBounds(next)
      },
      setVisible(visible) {
        if (!contents.isDestroyed()) view.setVisible(visible)
      },
      setBackgroundColor(color) { view.setBackgroundColor(color) },
    }
  }
  const view = new BrowserView({ webPreferences })
  const contents = view.webContents
  let attached = false
  let bounds: Rectangle | undefined
  let visible = true
  const applyBounds = (): void => {
    if (!attached) return
    view.setBounds(visible && bounds !== undefined ? bounds : { x: 0, y: 0, width: 0, height: 0 })
  }
  return {
    webContents: contents,
    attach() {
      if (attached || owner.isDestroyed()) return
      attached = true
      owner.addBrowserView?.(view)
      applyBounds()
    },
    detach() {
      if (!attached) return
      attached = false
      if (!owner.isDestroyed()) owner.removeBrowserView?.(view)
    },
    setBounds(next) {
      bounds = next
      applyBounds()
    },
    setVisible(next) {
      visible = next
      applyBounds()
    },
    setBackgroundColor(color) { view.setBackgroundColor(color) },
  }
}
