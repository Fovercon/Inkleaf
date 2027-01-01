import { EditorPane } from './editor'

// Markdown blocks follow document order. Read live positions (images and
// fonts can reflow) but only probe the blocks around the visible boundary.
// A folded section has no box and must never count as the top of the page.
export function lineAtEdge(scroller: HTMLElement) {
  const threshold = scroller.getBoundingClientRect().top + 24
  const blocks = scroller.querySelectorAll<HTMLElement>('[data-source-line]')
  let lo = 0, hi = blocks.length, line = 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    let i = mid, top = Infinity
    for (; i < hi; i++) {
      const rect = blocks[i].getBoundingClientRect()
      if (rect.width || rect.height) { top = rect.top; break }
    }
    if (top > threshold) {
      hi = mid
    } else {
      line = Number(blocks[i].dataset.sourceLine) || line
      lo = i + 1
    }
  }
  return line
}

/**
 * Bidirectional scroll sync between the CodeMirror editor and the rendered preview,
 * mapped through the `data-source-line` attributes injected during markdown rendering.
 */
export function setupSync(editor: EditorPane, previewScroller: HTMLElement, isEnabled: () => boolean) {
  let syncing = false
  let timer: number | undefined
  const unlock = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      syncing = false
    }, 80)
  }

  editor.onScroll(() => {
    if (syncing || !isEnabled()) return
    syncing = true
    const line = editor.lineAtTop()
    let target: HTMLElement | null = null
    previewScroller.querySelectorAll<HTMLElement>('[data-source-line]').forEach((el) => {
      const l = Number(el.dataset.sourceLine)
      if (l <= line) target = el
    })
    if (target) {
      const t = target as HTMLElement
      const top =
        t.getBoundingClientRect().top -
        previewScroller.getBoundingClientRect().top +
        previewScroller.scrollTop -
        8
      previewScroller.scrollTo({ top: Math.max(0, top) })
    }
    unlock()
  })

  const scrollEditorToPreview = () => {
    // CodeMirror reuses its scroller across files. Zero is a real saved
    // position and doesn't require measuring every block in a long document.
    if (previewScroller.scrollTop === 0) {
      editor.scrollToLine(1)
      return
    }
    const line = lineAtEdge(previewScroller)
    if (line > 1) editor.scrollToLine(line)
  }

  previewScroller.addEventListener(
    'scroll',
    () => {
      if (syncing || !isEnabled()) return
      syncing = true
      scrollEditorToPreview()
      unlock()
    },
    { passive: true },
  )
  // Do not let the editor's initial scroll override a restored reading position.
  // Searches already position both panes more precisely than the block map.
  return (position: () => void, followPreview = false) => {
    syncing = true
    try {
      position()
      if (followPreview && isEnabled()) scrollEditorToPreview()
    } finally { unlock() }
  }
}
