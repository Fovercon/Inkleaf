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
  const copy = document.createElement('button')
  copy.type = 'button'
  copy.textContent = '复制'
  copy.setAttribute('aria-label', language ? `复制 ${language} 代码` : '复制代码')
  tools.append(label, status, copy)
  pre.replaceWith(frame)
  frame.append(tools, pre)

  let reset: number | undefined
  copy.addEventListener('click', async () => {
    if (signal.aborted || !copy.isConnected || copy.hasAttribute('aria-busy')) return
    clearTimeout(reset)
    status.textContent = ''
    copy.setAttribute('aria-busy', 'true')
    let message = '已复制'
    try {
      await navigator.clipboard.writeText(source)
    } catch {
      message = '复制失败，请手动复制'
    }
    if (signal.aborted || !copy.isConnected) return
    copy.removeAttribute('aria-busy')
    status.textContent = message
    reset = window.setTimeout(() => { if (!signal.aborted) status.textContent = '' }, 3000)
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
