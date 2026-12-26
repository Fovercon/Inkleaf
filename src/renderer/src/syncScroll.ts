import { EditorPane } from './editor'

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
    const threshold = previewScroller.getBoundingClientRect().top + 24
    let line = 1
    previewScroller.querySelectorAll<HTMLElement>('[data-source-line]').forEach((el) => {
      if (el.getBoundingClientRect().top <= threshold) {
        line = Math.max(line, Number(el.dataset.sourceLine))
      }
    })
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
