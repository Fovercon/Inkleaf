import type { EditorPane } from './editor'

export type SourcePane = 'editor' | 'preview'

// Only the visible split changes. Saved layouts and divider positions belong
// to the document workspace, never to the question panel.
export let chatPane: SourcePane | undefined
let changeLayout: (pane?: SourcePane) => void
let editor: EditorPane
const restored = new WeakSet<Range>()

/** Restoring a range on close must never trigger another network request. */
export function isRestoredSelection(selection: Selection) {
  return selection.rangeCount > 0 && restored.has(selection.getRangeAt(0))
}

export function setupChatWorkspace(source: EditorPane, reflow: () => void) {
  editor = source
  changeLayout = pane => { chatPane = pane; reflow() }
  document.getElementById('chat-pane-switch')!.onclick = () => {
    if (chatPane) changeLayout(chatPane === 'editor' ? 'preview' : 'editor')
  }
}

export function openChatWorkspace(path: string, origin?: SourcePane) {
  const preview = document.getElementById('preview')!
  const scroll = document.getElementById('preview-scroll')!
  const view = editor.view
  const primary = origin ?? (view?.hasFocus ? 'editor' : 'preview')
  const previewTop = scroll.scrollTop
  // Offscreen line heights are estimates. Restore the visible text, even
  // when rewrapping changes how tall the editor thinks earlier lines are.
  const editorScroll = view?.dom.offsetWidth ? captureEditorScroll(view) : undefined
  const doc = view?.state.doc, width = innerWidth
  const selection = window.getSelection()
  const excerpt = origin === 'preview' && selection?.rangeCount && !selection.isCollapsed &&
    preview.contains(selection.anchorNode) && preview.contains(selection.focusNode)
    ? selection.getRangeAt(0).cloneRange() : undefined
  const backwards = excerpt && selection?.anchorNode === excerpt.endContainer && selection.anchorOffset === excerpt.endOffset
  // A focused textarea replaces the native selection. Keep its source
  // visible without inserting highlights into the Markdown or its export.
  if (excerpt) CSS.highlights.set('inkleaf-chat-selection', new Highlight(excerpt))
  let moved = false
  const controller = new AbortController()
  const body = document.getElementById('doc-body')!
  const interact = (event: Event) => {
    if (!(event.target instanceof Element)) return
    chatPane = event.target.closest('#editor-pane') ? 'editor' : 'preview'
    moved = true
  }
  for (const type of ['wheel', 'pointerdown', 'keydown', 'touchstart']) {
    body.addEventListener(type, interact, { signal: controller.signal, passive: true })
  }
  changeLayout(primary)
  return (restore: boolean) => {
    controller.abort()
    CSS.highlights.delete('inkleaf-chat-selection')
    changeLayout()
    if (editor.currentPath !== path || view?.state.doc !== doc) return
    if (!moved && width === innerWidth) {
      scroll.scrollTop = previewTop
      if (view?.dom.offsetWidth) editorScroll?.()
    }
    if (restore && !moved && selection && excerpt && !excerpt.collapsed && preview.contains(excerpt.commonAncestorContainer)) {
      const { startContainer, startOffset, endContainer, endOffset } = excerpt
      if (backwards) selection.setBaseAndExtent(endContainer, endOffset, startContainer, startOffset)
      else selection.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset)
      if (selection.rangeCount) restored.add(selection.getRangeAt(0))
    }
  }
}

function captureEditorScroll(view: NonNullable<EditorPane['view']>) {
  const scroller = view.scrollDOM
  const width = scroller.clientWidth
  const first = view.lineBlockAtHeight(scroller.scrollTop + 8).from
  const lineOffset = () => {
    const box = view.coordsAtPos(first)
    return box && box.top - scroller.getBoundingClientRect().top
  }
  const offset = lineOffset()
  const snapshot = view.scrollSnapshot()
  return () => {
    view.dispatch({ effects: snapshot })
    // coordsAtPos flushes pending CodeMirror measurement, including the
    // snapshot, before we correct any remaining on-screen displacement.
    if (offset == null || width !== scroller.clientWidth) return
    const current = lineOffset()
    if (current != null && Math.abs(current - offset) > 1) scroller.scrollTop += current - offset
  }
}
