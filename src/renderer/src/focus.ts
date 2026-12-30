/**
 * 专注模式与打字机滚动的开关和持久化。
 * - focus：编辑时两栏按光标同步强调，阅读时跟随视口中部。
 * - typewriter：输入时保持光标垂直居中（由 EditorPane 实现，这里只管开关与持久化）。
 */
import { getState, saveState } from './state'
import type { EditorPane } from './editor'
import { matchesPreviewSource } from './preview'
import type { EditorState } from '@codemirror/state'

let refreshHighlight: (() => void) | undefined

export function applyFocusModes() {
  const s = getState()
  document.body.classList.toggle('focus-mode', s.focusMode)
  document.body.classList.toggle('typewriter-mode', s.typewriter)
  refreshHighlight?.()
}

export function toggleFocusMode() {
  const s = getState()
  s.focusMode = !s.focusMode
  saveState()
  applyFocusModes()
}

export function toggleTypewriter() {
  const s = getState()
  s.typewriter = !s.typewriter
  saveState()
  applyFocusModes()
}

export function setupFocusHighlight(scroller: HTMLElement, container: HTMLElement, editor: EditorPane) {
  let active: Element | null = null
  let branch: Element[] = []
  let frame = 0
  let blocks: { el: HTMLElement; first: number; last: number }[] | undefined
  const atCursor = ({ doc, selection }: EditorState) => {
    const line = doc.lineAt(selection.main.head)
    if (!line.text.trim()) return null
    // Read source ranges once per preview. Children come after their parents
    // in the DOM, so reverse order picks a task before its enclosing list.
    blocks ??= matchesPreviewSource(container, editor.currentPath, editor.getContent())
      ? Array.from(container.querySelectorAll<HTMLElement>('[data-source-line][data-source-last-line]'),
          el => ({ el, first: Number(el.dataset.sourceLine), last: Number(el.dataset.sourceLastLine) })).reverse()
      : []
    const block = blocks.find(b => b.first <= line.number && b.last >= line.number)?.el
    if (!block || !container.contains(block)) return null
    const box = block.getBoundingClientRect(), page = scroller.getBoundingClientRect()
    return box.height && box.bottom > page.top && box.top < page.bottom ? block : null
  }
  const mark = () => {
    frame = 0
    let target: Element | null = null
    if (getState().focusMode && scroller.clientHeight) {
      if (editor.view?.hasFocus && editor.view.dom.offsetWidth) {
        target = atCursor(editor.view.state)
      } else {
        const mid = scroller.getBoundingClientRect().top + scroller.clientHeight / 2
        for (const el of container.children) {
          const rect = el.getBoundingClientRect()
          if (!rect.height) continue
          if (rect.top > mid && target) break
          target = el
        }
      }
    }
    if (target === active) return
    // Keep focus styling local. A :has() on the preview makes unrelated
    // progress and editor mutations invalidate the entire workspace.
    container.classList.toggle('has-focus-block', !!target)
    for (const el of branch) el.classList.remove('focus-active', 'focus-group')
    branch = []
    active = target
    for (let el = target; el && el !== container; el = el.parentElement) {
      el.classList.add('focus-active')
      if (el !== target && el.matches('ul,ol,blockquote')) el.classList.add('focus-group')
      branch.push(el)
    }
  }
  const schedule = () => {
    if (getState().focusMode && !frame) frame = requestAnimationFrame(mark)
  }
  refreshHighlight = () => { cancelAnimationFrame(frame); mark() }
  editor.onCursorActivity = changed => {
    // Never apply a new line number to the old preview during the edit debounce.
    if (changed) blocks = []
    schedule()
  }
  scroller.addEventListener('scroll', schedule, { passive: true })
  new MutationObserver(() => { blocks = undefined; schedule() }).observe(container, { childList: true })
  const resize = new ResizeObserver(schedule)
  resize.observe(scroller)
  resize.observe(container)
  mark()
}
