import { EditorView } from '@codemirror/view'
import type { SearchMatch } from '../../shared/knowledge'

export function searchSnippet(hit: SearchMatch): DocumentFragment {
  const fragment = document.createDocumentFragment()
  if (!hit.range) {
    fragment.append(hit.text)
    return fragment
  }
  const { from, to, snippetFrom } = hit.range
  const start = from - snippetFrom, end = Math.min(hit.text.length, to - snippetFrom)
  const mark = document.createElement('mark')
  mark.textContent = to === from ? '│' : hit.text.slice(start, end) + (to - snippetFrom > end ? '…' : '')
  if (to === from) mark.setAttribute('aria-label', '匹配位置')
  fragment.append(hit.text.slice(0, start), mark, hit.text.slice(end))
  return fragment
}

/** Map a source occurrence only when it is also identifiable in the rendered block. */
function renderedOffset(raw: string, visible: string, offset: number, needle: string): number | null {
  if (!needle || !visible.includes(needle)) return null
  const direct = raw.indexOf(visible)
  if (direct >= 0 && raw.indexOf(visible, direct + 1) < 0) {
    const pos = offset - direct
    return pos >= 0 && visible.startsWith(needle, pos) ? pos : null
  }
  // Markdown delimiters can split a paragraph into several text nodes. Match by
  // occurrence within that block only if every source occurrence is visible.
  let rawAt = raw.indexOf(needle), domAt = visible.indexOf(needle), result: number | null = null
  while (rawAt >= 0 && domAt >= 0) {
    if (rawAt === offset) result = domAt
    rawAt = raw.indexOf(needle, rawAt + 1)
    domAt = visible.indexOf(needle, domAt + 1)
  }
  return rawAt === domAt ? result : null
}

function previewRange(view: EditorView, preview: HTMLElement, line: number, from: number, to: number): Range | null {
  const doc = view.state.doc, endLine = doc.lineAt(to).number
  const blocks = Array.from(preview.querySelectorAll<HTMLElement>('[data-source-last-line]'))
  const block = blocks.reverse().find(el => Number(el.dataset.sourceLine) <= line && Number(el.dataset.sourceLastLine) >= endLine)
  if (!block) return null
  const first = Number(block.dataset.sourceLine), last = Number(block.dataset.sourceLastLine)
  if (first < 1 || last > doc.lines || first > last) return null
  const start = doc.line(first).from
  const raw = doc.sliceString(start, doc.line(last).to)
  const needle = doc.sliceString(from, to)
  const visible = block.textContent ?? ''
  const pos = renderedOffset(raw, visible, from - start, needle)
  if (pos === null) return null

  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let offset = 0, started = false
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const next = offset + (node as Text).length
    if (!started && pos < next) {
      range.setStart(node, pos - offset)
      started = true
    }
    if (started && pos + needle.length <= next) {
      range.setEnd(node, pos + needle.length - offset)
      return range
    }
    offset = next
  }
  return null
}

export async function verifySearchRevision(source: string, revision: string): Promise<void> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
  const current = [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  if (current !== revision) throw new Error('文档自搜索后已有修改，请重新搜索。')
}

export function revealSearchResult(hit: SearchMatch, view: EditorView, preview: HTMLElement, scroller: HTMLElement, showEditor: () => void) {
  const range = hit.range
  if (!range) return
  const { editorFrom: start, editorTo: end } = range
  const target = scroller.clientHeight ? previewRange(view, preview, hit.line, start, end) : null
  const key = 'inkleaf-search-hit'
  CSS.highlights.delete(key)
  if (target && target.getClientRects().length) {
    const highlight = new Highlight(target)
    CSS.highlights.set(key, highlight)
    const rect = target.getClientRects()[0]
    scroller.scrollTop += rect.top - scroller.getBoundingClientRect().top - scroller.clientHeight / 2
    window.setTimeout(() => { if (CSS.highlights.get(key) === highlight) CSS.highlights.delete(key) }, 6000)
  } else {
    // Metadata, Markdown syntax and zero-width regex matches may have no visible glyph.
    showEditor()
    view.focus()
  }
  view.dispatch({ selection: { anchor: start, head: end }, effects: EditorView.scrollIntoView(start, { y: 'center' }) })
}
