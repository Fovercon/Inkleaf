import '../styles/immersive.css'

/** Overlay the controls without resizing the scroll container or moving its reading anchor. */
export function setupImmersiveReading(preview: HTMLElement, exit: () => void) {
  const controls = [...document.querySelectorAll<HTMLElement>('#titlebar, #document-bar, #preview-pane > .pane-heading')]
  const layout = document.getElementById('btn-layout-menu')!
  const menus = ':is(#layout-menu, #file-menu, .settings-popover):popover-open'
  const overlays = 'dialog[open], #pc-overlay.visible, .ink-update-overlay:not([hidden])'
  let active = false
  let keyboard = false
  let pointer = false
  let timer: number | undefined
  let introUntil = 0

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
      exit()
    } else {
      keyboard = true
      reveal(true)
      layout.focus({ preventScroll: true })
    }
  }, true)

  return (enabled: boolean) => {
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
}
