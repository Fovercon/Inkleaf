/**
 * 专注模式与打字机滚动的开关和持久化。
 * - focus：预览侧高亮视口中部块级元素、其余淡出；编辑器侧高亮当前行（basicSetup 已带 activeLine）。
 * - typewriter：输入时保持光标垂直居中（由 EditorPane 实现，这里只管开关与持久化）。
 */
import { getState, saveState } from './state'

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

/** 在预览容器上标记"当前阅读位置"的块级元素（仅在专注模式下产生视觉差） */
export function setupFocusHighlight(scroller: HTMLElement, container: HTMLElement) {
  let active: Element | null = null
  let frame = 0
  const mark = () => {
    frame = 0
    let target: Element | null = null
    if (getState().focusMode && scroller.clientHeight) {
      const mid = scroller.getBoundingClientRect().top + scroller.clientHeight / 2
      for (const el of container.children) {
        const rect = el.getBoundingClientRect()
        if (!rect.height) continue
        if (rect.top > mid && target) break
        target = el
      }
    }
    if (target === active) return
    // Keep focus styling local. A :has() on the preview makes unrelated
    // progress and editor mutations invalidate the entire workspace.
    container.classList.toggle('has-focus-block', !!target)
    active?.classList.remove('focus-active')
    active = target
    active?.classList.add('focus-active')
  }
  const schedule = () => {
    if (getState().focusMode && !frame) frame = requestAnimationFrame(mark)
  }
  refreshHighlight = () => { cancelAnimationFrame(frame); mark() }
  scroller.addEventListener('scroll', schedule, { passive: true })
  new MutationObserver(schedule).observe(container, { childList: true })
  const resize = new ResizeObserver(schedule)
  resize.observe(scroller)
  resize.observe(container)
  mark()
}
