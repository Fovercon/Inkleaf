import '../styles/toolDialog.css'

/** Shared local tools: native dialog focus containment, explicit busy/error states. */
export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag); node.textContent = text; node.className = className; return node
}
export function input(label: string, value = '', type = 'text') {
  const wrap = element('label', label, 'tool-field'), field = element('input')
  field.type = type; field.value = value; field.setAttribute('aria-label', label); wrap.append(field)
  return { wrap, field }
}
export function toolDialog(title: string, wide = false, stacked = false) {
  return createDialog(title, { wide, stacked })
}
/** Pickers have no pending edits to cancel. Their header is the only dismiss button. */
export function toolPicker(title: string) {
  return createDialog(title, { picker: true })
}
function createDialog(title: string, { wide, stacked, picker }: { wide?: boolean; stacked?: boolean; picker?: boolean }) {
  const previous = document.querySelector<HTMLDialogElement>('dialog.knowledge-dialog')
  if (previous && !stacked) { previous.close(); previous.remove() }
  const prior = document.activeElement as HTMLElement | null
  const dialog = element('dialog', '', 'knowledge-dialog' + (wide ? ' wide' : ''))
  const header = element('header', '', 'tool-header')
  const heading = element('h2', title), body = element('div', '', 'tool-body')
  heading.id = stacked ? 'conflict-heading' : 'tool-heading'; dialog.setAttribute('aria-labelledby', heading.id)
  const dismiss = element('button', '×', 'tool-close')
  dismiss.type = 'button'
  dismiss.setAttribute('aria-label', stacked ? '稍后处理保存冲突' : '关闭' + title)
  header.append(heading, dismiss)
  const status = element('p', '', 'tool-status'); status.setAttribute('role', 'status')
  const footer = element('div', '', 'tool-actions')
  let busy = false
  dismiss.onclick = () => { if (!busy) dialog.close() }
  const close = picker ? dismiss : element('button', '关闭')
  if (!picker) {
    close.onclick = dismiss.onclick
    footer.append(close)
  }
  close.autofocus = true
  dialog.addEventListener('cancel', e => { if (busy) e.preventDefault() })
  dialog.addEventListener('close', () => {
    dialog.remove()
    // Native focus restoration runs before this queued event. Keep any new
    // focus the user has moved to, including a freshly reopened popover.
    if (document.activeElement !== document.body || document.querySelector('dialog[open]')) return
    if (prior?.isConnected && prior !== document.body) prior.focus()
    else document.getElementById('btn-tools')?.focus()
  }, { once: true })
  dialog.append(header, body, status, footer); document.body.append(dialog); dialog.showModal()

  // Callers populate the form after showModal(), sometimes in an initial run().
  // Respect explicit focus (e.g. the tool search) and never refocus on later runs.
  let initialFocus = true
  function focusForm() {
    if (!initialFocus || busy) return
    initialFocus = false
    if (!dialog.open || !dialog.isConnected) return
    const active = document.activeElement
    if (active !== close && active !== dialog && active !== document.body) return
    const fields = body.querySelectorAll<HTMLElement>('input:enabled, select:enabled, textarea:enabled')
    const first = [...fields].find(field => field.getClientRects().length)
    ;(first ?? close).focus({ preventScroll: true })
  }
  queueMicrotask(focusForm)
  const run = async (operation: () => unknown | Promise<unknown>) => {
    if (busy) return
    busy = true; dialog.setAttribute('aria-busy', 'true')
    status.classList.remove('error'); status.textContent = '正在处理…'
    const controls = [...dialog.querySelectorAll<HTMLInputElement>('button, input, select, textarea')]
    const disabled = controls.map(c => c.disabled); controls.forEach(c => c.disabled = true)
    try { await operation(); if (status.textContent === '正在处理…') status.textContent = '' }
    catch (error) { status.textContent = error instanceof Error ? error.message : String(error); status.classList.add('error') }
    finally {
      busy = false
      dialog.removeAttribute('aria-busy')
      controls.forEach((c, i) => c.disabled = disabled[i])
      focusForm()
    }
  }
  const button = (label: string, operation: () => unknown | Promise<unknown>, parent: HTMLElement = footer) => {
    const b = element('button', label); b.onclick = () => void run(operation); parent.append(b); return b
  }
  return { dialog, body, status, footer, button, run }
}
export type ToolDialog = ReturnType<typeof toolDialog>
