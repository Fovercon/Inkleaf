import { attachResizer } from './panels'
import { preserveReadingPosition } from './readingPosition'

const key = 'inkleaf:chat-width'
const min = 340
let preferred: number | undefined
let tentative: number | undefined

// sessionStorage is local to this window. The temporary width of a narrow
// workspace must never replace the last deliberately chosen width.
try {
  const value = Number(sessionStorage.getItem(key))
  if (Number.isSafeInteger(value) && value >= min) preferred = value
} catch { /* Retain the preference in memory when storage is unavailable. */ }

export function sizeChat(reserve: number) {
  const handle = document.getElementById('resizer-chat')
  if (!handle) return
  const max = Math.max(min, window.innerWidth - reserve)
  handle.setAttribute('aria-valuemax', String(max))
  const auto = Math.max(min, Math.min(420, Math.round(window.innerWidth * 0.32)))
  const width = Math.min(max, tentative ?? preferred ?? auto) + 'px'
  if (document.body.style.getPropertyValue('--chat-width') === width) return
  // Keep the last line in view during a stream. If the reader scrolled up
  // within a long answer, preserve the text at the top instead.
  const log = document.querySelector<HTMLElement>('#ai-chat-panel .model-messages')!
  const apply = () => document.body.style.setProperty('--chat-width', width)
  if (log.scrollHeight - log.clientHeight - log.scrollTop < 2) {
    apply()
    log.scrollTop = log.scrollHeight
  } else preserveReadingPosition(log, log, apply)
}

export function attachChatResizer(reflow: () => void, signal: AbortSignal) {
  const panel = document.getElementById('ai-chat-panel')!
  const handle = document.createElement('div')
  handle.id = 'resizer-chat'
  handle.className = 'resizer'
  handle.tabIndex = 0
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-orientation', 'vertical')
  handle.setAttribute('aria-controls', panel.id)
  handle.setAttribute('aria-label', '问询侧栏宽度')
  handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Enter')
  handle.dataset.tooltip = '拖动或按左右方向键调宽，双击或按 Enter 恢复自动宽度'
  panel.before(handle)
  const commit = (width?: number) => {
    preferred = width
    tentative = undefined
    try {
      if (width === undefined) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, String(width))
    } catch { /* In-memory resizing still works. */ }
    reflow()
  }
  attachResizer(handle, panel, { min, max: innerWidth, slot: 'right' }, {
    preview(width) { tentative = width; reflow() },
    commit, signal,
  })
  handle.ondblclick = () => commit()
  handle.onkeydown = e => {
    if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || handle.classList.contains('active')) return
    e.preventDefault()
    commit()
  }
  signal.addEventListener('abort', () => {
    handle.remove()
    tentative = undefined
  }, { once: true })
  return () => {
    // A file switch can fold the panel before pointerup. Take the scroll
    // snapshot at the committed width, not a discarded drag preview.
    if (tentative !== undefined) {
      tentative = undefined
      reflow()
    }
  }
}
