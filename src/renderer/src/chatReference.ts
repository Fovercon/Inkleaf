import { REFERENCE_LIMIT } from '../../shared/services'
import { chatChapter } from './chatChapter'
import { sourceNames, type ChatSource, type ChatThread } from './chatThread'
import { chatChapterLine, chatDocumentLength, visibleChatPane } from './chatWorkspace'
import type { DocumentToolsContext } from './documentTools'
import { captureModelSelection } from './modelSelection'
import { surfaceButton as button } from './modelSurface'
import { matchesPreviewSource } from './preview'
import { element } from './toolDialog'

// A debounced preview can still show words removed from the editor.
export function liveModelSelection(...args: Parameters<typeof captureModelSelection>) {
  const selection = captureModelSelection(...args)
  if (selection?.pane === 'preview' &&
      !matchesPreviewSource(document.getElementById('preview')!, selection.path, selection.expected)) return
  return selection
}

export function staleReference(ctx: DocumentToolsContext, source: ChatSource) {
  if (source.action === 'none') return
  const current = ctx.content()
  if (source.action === 'selection') {
    if (current !== source.expected) return '文档已修改，请重新选择文字。'
  } else if (source.action === 'document') {
    if (current !== source.text) return '文档已修改，请先更新引用。'
  } else {
    const now = chatChapter(current, source.startLine)
    if (now?.startLine !== source.startLine || now.text !== source.text) return '文档已修改，请重新引用当前章节。'
  }
}

export function referenceLabel(source: ChatSource) {
  if (source.action === 'none') return '不引用文档'
  return source.action === 'chapter' ? `章节（第 ${source.startLine}–${source.endLine} 行）` : sourceNames[source.action]
}

export function chatReference(ctx: DocumentToolsContext, thread: ChatThread, status: HTMLElement,
  change: (next: ChatSource) => void) {
  const { path } = thread.source
  const group = element('div', '', 'model-scope model-surface-actions')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', '问询范围')
  const note = element('p', '', 'model-scope-note')
  note.setAttribute('role', 'status')
  const row = element('div', '', 'model-reference-row model-surface-actions')
  const quote = element('details', '', 'model-source')
  const summary = element('summary'), excerpt = element('blockquote')
  quote.append(summary, excerpt)
  row.append(quote)
  const read = (action: ChatSource['action']): ChatSource | undefined => {
    if (ctx.path() !== path) return
    const pane = visibleChatPane()
    if (action === 'none') return { action, path, pane, text: '' }
    if (action === 'selection') {
      const selection = liveModelSelection(ctx, false, pane === 'editor')
      if (!selection) status.textContent = '请先在正文中选中文字，再点「选文」。'
      else if (selection.text.length > REFERENCE_LIMIT) status.textContent = '选文超过 20000 个字符，请缩小选择范围。'
      else return { action, ...selection }
      return
    }
    const text = ctx.content()
    if (action === 'chapter') {
      if (pane === 'preview' && !matchesPreviewSource(document.getElementById('preview')!, path, text)) {
        status.textContent = '阅读区正在更新，请稍后再引用章节。'
        return
      }
      const chapter = chatChapter(text, chatChapterLine(pane))
      if (!chapter) status.textContent = '当前位置没有章节标题，请定位到标题下方或改用选文。'
      else if (chapter.text.length > REFERENCE_LIMIT) status.textContent = '当前章节超过 20000 个字符，请改用选文或直接提问。'
      else return { action, path, pane, ...chapter }
    } else if (text.length > REFERENCE_LIMIT) status.textContent = '全文超过 20000 个字符，请改用章节或选文。'
    else if (!text.trim()) status.textContent = '当前文档为空，可以不引用文档直接提问。'
    else return { action, path, pane, text }
  }
  const choose = (action: ChatSource['action']) => {
    const next = read(action)
    if (!next) return
    const previous = thread.source
    if (next.action === previous.action && next.text === previous.text &&
        (next.action !== 'selection' || thread.matches(next)) &&
        (next.action !== 'chapter' || (previous.action === 'chapter' && previous.startLine === next.startLine))) {
      status.textContent = action === 'none' ? '当前未引用文档。' : '引用未变，已保留本轮对话。'
      return
    }
    change(next)
  }
  const options = {
    none: button('不引用', () => choose('none'), group),
    selection: button('选文', () => choose('selection'), group),
    chapter: button('当前章节', () => choose('chapter'), group),
    document: button('引用全文', () => choose('document'), group),
  }
  options.none.title = '直接提问，不发送文档或其他范围的对话'
  options.selection.title = '引用在正文中选中的文字'
  options.selection.onpointerdown = e => e.preventDefault()
  options.chapter.title = '引用编辑光标或阅读区顶部所在的章节，包含下级标题'
  const refresh = button('更新引用', () => choose(thread.source.action), row)
  refresh.title = '重新读取当前内容，保留原问答和草稿'
  let busy = false
  const updateLength = () => {
    const length = chatDocumentLength()
    const reason = !length ? '文档为空，可直接提问。' : length > REFERENCE_LIMIT
      ? `全文 ${length} 字符，超过 20000 上限。可改用章节、选文或直接提问。` : ''
    options.document.disabled = refresh.disabled = busy || !!reason
    const changed = thread.source.action === 'document' && !reason && thread.source.text !== ctx.content()
    note.textContent = reason || (changed ? '文档已修改。更新引用后可保留问答和草稿。' : '')
    note.hidden = !note.textContent
    refresh.classList.toggle('model-update-needed', changed)
    options.document.title = reason || `在本机预览全文（${length} 个字符）`
  }
  const render = () => {
    const source = thread.source
    for (const [action, control] of Object.entries(options)) control.setAttribute('aria-pressed', String(action === source.action))
    row.hidden = source.action === 'none'
    refresh.hidden = source.action !== 'document'
    summary.textContent = `引用${sourceNames[source.action]} · v${thread.version} · ${source.text.length} 字符` +
      (source.action === 'chapter' ? ` · 第 ${source.startLine}–${source.endLine} 行` : '')
    summary.title = `${source.path.split(/[\\/]/).pop()} · ${referenceLabel(source)}`
    excerpt.textContent = source.text
    excerpt.scrollTop = 0
    quote.open = source.action === 'document' || source.action === 'chapter'
    updateLength()
  }
  render()
  return {
    group, note, row, quote, excerpt, read, render, updateLength,
    disable(value: boolean) {
      if (busy === value) return
      busy = value
      for (const control of Object.values(options)) control.disabled = busy
      updateLength()
    },
  }
}
