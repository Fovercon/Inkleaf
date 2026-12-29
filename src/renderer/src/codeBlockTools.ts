// HTML in the document can use the same classes. Only host-created frames
// receive handlers and only those frames should be unwrapped on export.
const frames = new WeakSet<Element>()

export function addCodeBlockTools(code: HTMLElement, language: string, source: string, signal: AbortSignal) {
  const pre = code.parentElement
  if (!pre || !source || code.textContent !== source || pre.childNodes.length !== 1 || pre.closest('a, button, label, svg')) return

  const frame = document.createElement('div')
  frame.className = 'ink-code-block'
  frames.add(frame)
  const tools = document.createElement('div')
  tools.className = 'ink-code-tools'
  const label = document.createElement('span')
  label.className = 'ink-code-language'
  label.textContent = language || '纯文本'
  const status = document.createElement('span')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-atomic', 'true')
  const copy = document.createElement('button')
  copy.type = 'button'
  copy.textContent = '复制'
  copy.setAttribute('aria-label', language ? `复制 ${language} 代码` : '复制代码')
  tools.append(label, status, copy)
  pre.replaceWith(frame)
  frame.append(tools, pre)

  // A copy owns at most one timer, first for delayed progress and then
  // for its result. Retrying or replacing the preview retires both.
  let timer: number | undefined
  const reset = () => {
    clearTimeout(timer)
    copy.removeAttribute('aria-busy')
    delete tools.dataset.copyState
    status.textContent = ''
    signal.removeEventListener('abort', reset)
  }
  copy.addEventListener('click', async () => {
    if (signal.aborted || !copy.isConnected || copy.hasAttribute('aria-busy')) return
    reset()
    signal.addEventListener('abort', reset, { once: true })
    copy.setAttribute('aria-busy', 'true')
    timer = window.setTimeout(() => { status.textContent = '复制中…' }, 250)
    let copied = false
    try {
      await navigator.clipboard.writeText(source)
      copied = true
    } catch {
      // Clipboard access may be denied. Leave the source selectable.
    }
    clearTimeout(timer)
    if (signal.aborted || !copy.isConnected) return
    copy.removeAttribute('aria-busy')
    tools.dataset.copyState = copied ? 'success' : 'error'
    status.textContent = copied ? '已复制' : '复制失败，请手动复制'
    timer = window.setTimeout(reset, copied ? 1800 : 4000)
  }, { signal })
}

export function clonePreviewForExport(container: HTMLElement): HTMLElement {
  const clone = container.cloneNode(true) as HTMLElement
  const copies = clone.querySelectorAll('.ink-code-block')
  container.querySelectorAll('.ink-code-block').forEach((frame, i) => {
    if (frames.has(frame)) copies[i].replaceWith(copies[i].querySelector(':scope > pre')!)
  })
  return clone
}
