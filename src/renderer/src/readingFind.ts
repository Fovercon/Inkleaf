import '../styles/readingFind.css'
import { runtime } from './state'
import { escapeRegExp } from './util'

/** Keep text offsets in DOM order. Inline markup can split one match across
 * nodes, but consecutive paragraphs and table cells must never form a word. */
function readingText(root: HTMLElement) {
  const spans: { start: number, node: Text }[] = []
  let text = ''
  function visit(node: Node) {
    if (node instanceof Text) {
      if (!node.length) return
      spans.push({ start: text.length, node })
      text += node.data
      return
    }
    if (!(node instanceof Element)) return
    if (node.matches('br, button, script, style, [hidden], .ink-code-tools, .katex-mathml, .image-error-path')) {
      text += '\n'
      return
    }
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return
    const block = !style.display.startsWith('inline') && style.display !== 'contents'
    if (block) text += '\n'
    if (node.matches('details:not([open])')) {
      const summary = node.querySelector(':scope > summary')
      if (summary) visit(summary)
    } else {
      for (const child of node.childNodes) visit(child)
    }
    if (block) text += '\n'
  }
  visit(root)

  function spanAt(offset: number) {
    let lo = 0, hi = spans.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (spans[mid].start <= offset) lo = mid
      else hi = mid
    }
    return spans[lo]
  }
  function range(from: number, length: number) {
    const start = spanAt(from), end = spanAt(from + length - 1)
    const r = new Range()
    r.setStart(start.node, from - start.start)
    r.setEnd(end.node, from + length - end.start)
    return r
  }
  return { text, range }
}

export function setupReadingFind(scroller: HTMLElement, preview: HTMLElement) {
  const pane = scroller.parentElement!
  const launcher = document.getElementById('btn-reading-find')!
  const bar = document.getElementById('reading-find')!
  const input = document.getElementById('reading-find-input') as HTMLInputElement
  const count = document.getElementById('reading-find-count')!
  const prev = document.getElementById('reading-find-prev') as HTMLButtonElement
  const next = document.getElementById('reading-find-next') as HTMLButtonElement
  const offsets: number[] = []
  let index: ReturnType<typeof readingText> | undefined
  let current = 0

  function show(at: number, scroll: boolean) {
    if (!offsets.length || !index) return
    current = (at + offsets.length) % offsets.length
    count.textContent = (current + 1) + ' / ' + offsets.length
    const range = index.range(offsets[current], input.value.length)
    const active = new Highlight(range)
    active.priority = 1
    CSS.highlights.set('inkleaf-find-current', active)
    if (!scroll) return
    const rect = range.getClientRects()[0]
    if (!rect) return
    const top = Math.max(scroller.getBoundingClientRect().top, pane.querySelector('.pane-heading')!.getBoundingClientRect().bottom)
    const bottom = bar.getBoundingClientRect().top
    if (rect.top < top + 8 || rect.bottom > bottom - 8) {
      scroller.scrollTop += rect.top - top - (bottom - top - rect.height) * 0.4
    }
    const row = range.startContainer.parentElement?.closest('pre, table')
    if (row && row.scrollWidth > row.clientWidth) {
      const bounds = row.getBoundingClientRect()
      if (rect.left < bounds.left || rect.right > bounds.right) row.scrollLeft += rect.left - bounds.left - 16
    }
  }

  function search(refresh = false) {
    CSS.highlights.delete('inkleaf-find-current')
    CSS.highlights.delete('inkleaf-find')
    offsets.length = 0
    const query = input.value
    if (query) {
      index ??= readingText(preview)
      const re = new RegExp(escapeRegExp(query), 'giu')
      const matches = new Highlight()
      for (const match of index.text.matchAll(re)) {
        offsets.push(match.index)
        // Limit live DOM ranges even for a single frequent character.
        // Navigation and counts still cover every occurrence.
        if (offsets.length <= 1000) matches.add(index.range(match.index, query.length))
      }
      if (matches.size) CSS.highlights.set('inkleaf-find', matches)
    }
    prev.disabled = next.disabled = !offsets.length
    if (offsets.length) show(refresh ? Math.min(current, offsets.length - 1) : 0, !refresh)
    else count.textContent = query ? '无匹配' : ''
  }

  function open() {
    if (!runtime.currentFile || !scroller.clientHeight) return
    if (bar.hidden) changes.observe(preview, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['open', 'hidden'] })
    bar.hidden = false
    launcher.setAttribute('aria-expanded', 'true')
    input.focus({ preventScroll: true })
    input.select()
  }

  function close(restoreFocus = true) {
    if (bar.hidden) return
    bar.hidden = true
    changes.disconnect()
    cancelAnimationFrame(pending)
    launcher.setAttribute('aria-expanded', 'false')
    input.value = ''
    index = undefined
    search()
    if (restoreFocus) {
      if (!scroller.hasAttribute('tabindex')) scroller.tabIndex = -1
      scroller.focus({ preventScroll: true })
    }
  }

  launcher.onclick = () => bar.hidden ? open() : close()
  document.getElementById('reading-find-close')!.onclick = () => close()
  prev.onclick = () => show(current - 1, true)
  next.onclick = () => show(current + 1, true)
  input.oninput = () => search()
  input.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    show(current + (event.shiftKey ? -1 : 1), true)
  }

  // Handle Escape before immersive mode, but leave dialogs, text inputs,
  // CodeMirror and the separate library accelerator in charge of their keys.
  window.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.shiftKey) return
    const mod = window.mdr.platform === 'darwin' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
    const find = mod && event.key.toLowerCase() === 'f'
    const escape = !bar.hidden && !event.metaKey && !event.ctrlKey && event.key === 'Escape'
    if (!find && !escape) return
    if (document.querySelector('dialog[open], :popover-open:not([role="tooltip"]), #pc-overlay.visible, body.lb-open, .ink-update-overlay:not([hidden]), .translation-popover')) return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('.cm-editor')) {
      if (find) close(false)
      return
    }
    if (target !== document.body && !pane.contains(target) && !target.closest('#btn-layout-menu, #btn-toggle-editor, #btn-toggle-preview')) return
    if (!bar.contains(target) && target.closest('input, textarea, select, [contenteditable="true"]')) return
    if (!runtime.currentFile || !scroller.clientHeight) return
    event.preventDefault()
    if (escape) close()
    else open()
  }, true)

  // Some renderers replace source text asynchronously, after the main
  // preview pass. Reindex once per frame without stealing the scroll position.
  let pending = 0
  const changes = new MutationObserver(() => {
    if (!index) return
    index = undefined
    pending = requestAnimationFrame(() => {
      if (!bar.hidden && !index) search(true)
    })
  })
  window.addEventListener('inkleaf-document-changed', () => close(false))
  new MutationObserver(() => {
    if (pane.classList.contains('pane-collapsed')) close(false)
  }).observe(pane, { attributes: true, attributeFilter: ['class'] })
}
