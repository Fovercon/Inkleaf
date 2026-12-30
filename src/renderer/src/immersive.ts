import '../styles/immersive.css'
import type { EditorPane } from './editor'
import type { PanelSlot } from './panels'
import type { LayoutMode } from './state'

export interface ReadingOrigin {
  mode: LayoutMode
  rail?: PanelSlot
  previewTop: number
  editorTop: number
  readingTop: number
}

/** Overlay the controls without resizing the scroll container or moving its reading anchor. */
export function setupImmersiveReading(preview: HTMLElement, editor: EditorPane, exit: (origin?: ReadingOrigin) => void) {
  const controls = [...document.querySelectorAll<HTMLElement>('#titlebar, #document-bar, #preview-pane > .pane-heading')]
  const layout = document.getElementById('btn-layout-menu')!
  const menus = ':is(#layout-menu, #file-menu, .settings-popover):popover-open'
  const overlays = 'dialog[open], #pc-overlay.visible, .ink-update-overlay:not([hidden])'
  let active = false
  let keyboard = false
  let pointer = false
  let timer: number | undefined
  let introUntil = 0

  // Record focus before a real pointer click moves it into the layout menu.
  let prior: HTMLElement | undefined
  const rememberFocus = () => {
    const current = document.activeElement
    prior = current instanceof HTMLElement && current.closest('#workspace') ? current : undefined
  }
  layout.addEventListener('pointerdown', rememberFocus)
  document.getElementById('layout-menu')!.addEventListener('beforetoggle', event => {
    if (event.newState === 'open' && document.activeElement !== layout) rememberFocus()
  })

  // Layout preferences already capture widths and panes on departure. Keep
  // the transient return point in this window, only for the same document.
  let origin: (ReadingOrigin & { focus?: HTMLElement }) | undefined
  window.addEventListener('inkleaf-document-changed', () => { origin = prior = undefined })
  function rememberOrigin(from: LayoutMode, to: LayoutMode, rail?: PanelSlot) {
    const focus = prior
    prior = undefined
    if (from === to) return
    origin = to === 'immersive' && editor.currentPath ? {
      mode: from, rail, focus, previewTop: preview.scrollTop,
      editorTop: editor.view?.scrollDOM.scrollTop ?? 0, readingTop: 0,
    } : undefined
    return origin
  }

  function reveal(show: boolean) {
    document.body.classList.toggle('reading-quiet', !show)
    if (!show && controls.some(el => el.contains(document.activeElement))) preview.focus({ preventScroll: true })
    for (const el of controls) el.inert = !show
  }

  function schedule() {
    clearTimeout(timer)
    if (!active || pointer || document.body.classList.contains('reading-quiet')) return
    timer = window.setTimeout(() => {
      if (document.querySelector(menus + ', ' + overlays)) return
      if (keyboard && controls.some(el => el.contains(document.activeElement))) return
      reveal(false)
    }, Math.max(1000, introUntil - performance.now()))
  }

  document.addEventListener('pointermove', event => {
    if (!active || event.buttons || event.pointerType === 'touch') return
    if (event.clientY <= 10) reveal(true)
    const over = event.target instanceof Element && !!event.target.closest('#titlebar, #document-bar, #preview-pane > .pane-heading, #statusbar')
    const next = over || event.clientY <= 10
    if (pointer !== next) {
      pointer = next
      schedule()
    }
  }, { passive: true })
  document.documentElement.addEventListener('pointerleave', () => { pointer = false; schedule() })
  document.addEventListener('pointerdown', () => { keyboard = false; schedule() }, true)
  document.addEventListener('focusin', schedule)
  document.addEventListener('toggle', event => {
    if (!(event.target instanceof Element && event.target.matches('#layout-menu, #file-menu, .settings-popover, dialog'))) return
    if (active && event.target.matches(menus)) reveal(true)
    schedule()
  }, true)

  document.addEventListener('keydown', event => {
    if (!active || event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Tab' || controls.some(el => el.contains(document.activeElement))) keyboard = true
    if (event.key !== 'Escape' && event.key !== 'F6') return
    // Let the topmost menu, selection or dialog handle its own dismissal first.
    if (document.querySelector(menus + ', ' + overlays + ', body.lb-open, .selection-actions, .translation-popover')) return
    if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable="true"]')) return
    event.preventDefault()
    if (event.key === 'Escape') {
      const source = origin
      origin = undefined
      exit(source)
      const focus = source?.focus
      if (focus?.isConnected && focus.getClientRects().length && !focus.closest('[inert]')) {
        if (focus === editor.view?.contentDOM) editor.focus()
        else focus.focus({ preventScroll: true })
      }
    } else {
      keyboard = true
      reveal(true)
      layout.focus({ preventScroll: true })
    }
  }, true)

  function setImmersive(enabled: boolean) {
    if (active === enabled) return
    active = enabled
    keyboard = pointer = false
    introUntil = performance.now() + 2200
    document.body.classList.toggle('immersive', active)
    if (active) preview.tabIndex = 0
    else preview.removeAttribute('tabindex')
    reveal(true)
    schedule()
  }
  return { setImmersive, rememberOrigin }
}
