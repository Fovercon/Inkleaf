import { basicSetup } from 'codemirror'
import { Decoration, EditorView, keymap } from '@codemirror/view'
import { Compartment, EditorSelection, EditorState } from '@codemirror/state'
import { historyField, indentMore, indentLess } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { foldState, HighlightStyle, syntaxHighlighting, unfoldEffect } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { tags } from '@lezer/highlight'
import { oneDarkTheme } from '@codemirror/theme-one-dark'
import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { frontmatterFold, frontmatterRange } from './frontmatterFold'

const AUTOSAVE_DELAY = 2000
const sessionFields = { history: historyField, folds: foldState }

// Scope the Markdown classes so a fenced language can use the same tags.
const markdownStyle = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.heading, class: 'cm-md-heading' },
  { tag: tags.link, class: 'cm-md-link' },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.labelName], class: 'cm-md-mark' },
], { scope: markdownLanguage }))

// Reuse the preview inks across paper changes without reconfiguring parsers.
const tokenInk = (token: string) => `color-mix(in srgb, var(--hl-${token}), var(--text) var(--editor-ink-boost, 0%))`
const codeStyle = syntaxHighlighting(HighlightStyle.define([
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.keyword, tags.modifier, tags.tagName, tags.deleted], color: tokenInk('keyword') },
  { tag: [tags.string, tags.character, tags.regexp, tags.inserted], color: tokenInk('string') },
  { tag: [tags.comment, tags.meta], color: tokenInk('comment') },
  { tag: [tags.number, tags.atom, tags.bool, tags.constant(tags.name)], color: tokenInk('number') },
  { tag: [tags.typeName, tags.className, tags.function(tags.name), tags.definition(tags.name)], color: tokenInk('title') },
  { tag: [tags.attributeName, tags.propertyName, tags.labelName, tags.escape], color: tokenInk('attr') },
  { tag: tags.invalid, color: 'var(--error-text)' },
]))

// Increase contrast only under the selection, without recoloring the page
// each time the user selects one word.
const selectedInk = Decoration.mark({ class: 'cm-selected-ink' })
const selectionInk = EditorView.outerDecorations.compute(['selection'], ({ selection }) =>
  Decoration.set(selection.ranges.filter(range => range.from < range.to).map(range => selectedInk.range(range.from, range.to))),
)

// CommonMark would mark only the inner pair in [[name|alias]]. Parse a
// complete wiki link inline, leaving escapes, code and unfinished input alone.
const wikiLink = /\[\[([^\[\]\n]+)\]\]/y
const editorMarkdown = markdown({
  base: markdownLanguage, codeLanguages: languages, addKeymap: true,
  extensions: {
    parseInline: [{
      name: 'WikiLink', before: 'Link',
      parse(cx, next, pos) {
        if (next !== 91 || cx.char(pos + 1) !== 91) return -1
        wikiLink.lastIndex = pos - cx.offset
        const match = wikiLink.exec(cx.text)
        if (!match || !match[1].trim()) return -1
        const end = pos + match[0].length
        return cx.addElement(cx.elt('Link', pos, end, [
          cx.elt('LinkMark', pos, pos + 2), cx.elt('LinkMark', end - 2, end),
        ]))
      },
    }],
  },
})

// Tools return a full document. Keep common text out of the edit so CodeMirror
// can preserve its history, folds and selections. Offsets use LF and UTF-16.
function toolEdit(before: string, after: string) {
  let from = 0, to = before.length, end = after.length
  while (from < to && before[from] === after[from]) from++
  const insidePair = (text: string, pos: number) => (text.codePointAt(pos - 1) ?? 0) > 0xffff
  if (insidePair(before, from) || insidePair(after, from)) from--
  while (to > from && end > from && before[to - 1] === after[end - 1]) { to--; end-- }
  if (insidePair(before, to) || insidePair(after, end)) { to++; end++ }
  return { from, to, insert: after.slice(from, end) }
}

// ---------- markdown formatting commands (Typora-style shortcuts) ----------

function toggleWrap(view: EditorView, mark: string, closeMark = mark): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const selected = state.sliceDoc(from, to)

  // unwrap: markers directly around the selection
  if (
    from >= mark.length &&
    state.sliceDoc(from - mark.length, from) === mark &&
    state.sliceDoc(to, to + closeMark.length) === closeMark
  ) {
    view.dispatch({
      changes: [
        { from: from - mark.length, to: from },
        { from: to, to: to + closeMark.length },
      ],
      selection: { anchor: from - mark.length, head: to - mark.length },
      scrollIntoView: true,
    })
    return true
  }
  // unwrap: selection itself carries the markers
  if (
    selected.length >= mark.length + closeMark.length &&
    selected.startsWith(mark) &&
    selected.endsWith(closeMark)
  ) {
    view.dispatch({
      changes: { from, to, insert: selected.slice(mark.length, selected.length - closeMark.length) },
      selection: { anchor: from, head: to - mark.length - closeMark.length },
    })
    return true
  }
  // wrap
  view.dispatch({
    changes: { from, to, insert: mark + selected + closeMark },
    selection: selected
      ? { anchor: from + mark.length, head: to + mark.length }
      : { anchor: from + mark.length },
  })
  return true
}

function toggleCodeBlock(view: EditorView): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const first = state.doc.lineAt(from)
  const last = state.doc.lineAt(to)
  const text = state.sliceDoc(first.from, last.to)

  if (text.startsWith('```') && text.includes('\n') && text.trimEnd().endsWith('```')) {
    const inner = text.replace(/^```[^\n]*\n/, '').replace(/\n```\s*$/, '')
    view.dispatch({ changes: { from: first.from, to: last.to, insert: inner } })
    return true
  }
  view.dispatch({
    changes: { from: first.from, to: last.to, insert: '```\n' + text + '\n```' },
    selection: { anchor: first.from + 3 },
  })
  return true
}

function insertLink(view: EditorView): boolean {
  const { state } = view
  const { from, to } = state.selection.main
  const sel = state.sliceDoc(from, to)

  if (sel.startsWith('[') && sel.endsWith(')')) {
    const m = /^\[([^\]]*)\]\((.*)\)$/.exec(sel)
    if (m) {
      view.dispatch({
        changes: { from, to, insert: m[1] },
        selection: { anchor: from, head: from + m[1].length },
      })
      return true
    }
  }
  const label = sel || '链接文字'
  view.dispatch({
    changes: { from, to, insert: `[${label}](url)` },
    selection: sel
      ? { anchor: from + label.length + 3, head: from + label.length + 6 }
      : { anchor: from + 1, head: from + 1 + label.length },
  })
  return true
}

async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer())
  const chunks: string[] = []
  for (let i = 0; i < buf.length; i += 0x8000) {
    chunks.push(String.fromCharCode(...buf.subarray(i, i + 0x8000)))
  }
  return btoa(chunks.join(''))
}

// ---------- editor pane ----------

export class SaveConflict extends Error {
  constructor(readonly path: string, readonly disk: string | null) {
    super(disk === null ? '原文件已被移除，草稿尚未保存' : '原文件已被其他程序修改，自动保存已暂停')
  }
}

export async function writeDraft(path: string, content: string, expected: string | null) {
  const result = await window.mdr.writeFile(path, content, expected)
  if (result && result.disk !== content) throw new SaveConflict(path, result.disk)
}

export class EditorPane {
  view: EditorView | null = null
  private themeComp = new Compartment()
  private mutationComp = new Compartment()
  private mutationLocked = false
  private path: string | null = null
  // While a deleted tab's neighbor loads there is no file to receive edits.
  private get readOnly() { return this.mutationLocked || !this.path }
  private dirty = false
  private diskContent = ''
  saveConflict: SaveConflict | null = null
  private saveTimer: number | null = null
  private saving: Promise<void> | null = null
  private dark = false
  private lineEnding = '\n'
  /** true while openFile/clear swap the document — suppresses dirty tracking and re-render */
  private loading = false
  onDirtyChange: ((dirty: boolean) => void) | null = null
  onDocChanged: (() => void) | null = null
  onCursorActivity: ((contentChanged: boolean) => void) | null = null
  onStatsChange: ((count: string, position?: string) => void) | null = null
  onSaveError: ((error: unknown) => void) | null = null
  onSlowSave: (() => void) | null = null

  /** 文档名缓存供给（[[ 补全用），由总装注入 */
  docNamesProvider: (() => Promise<{ name: string; path: string }[]>) | null = null
  private nameCache: { name: string; path: string }[] = []
  private nameCacheAt = 0

  private async freshNames(): Promise<{ name: string; path: string }[]> {
    if (Date.now() - this.nameCacheAt < 5000) return this.nameCache
    this.nameCache = (await this.docNamesProvider?.().catch(() => [])) ?? []
    this.nameCacheAt = Date.now()
    return this.nameCache
  }

  /** [[ 补全：输入 "[[" 后提示文档名，apply 插入 "名称]]" */
  private wikilinkCompletions = async (ctx: CompletionContext): Promise<CompletionResult | null> => {
    const before = ctx.matchBefore(/\[\[[^\[\]]*$/)
    if (!before) return null
    const from = before.from + 2
    if (ctx.pos - from > 60) return null
    const names = await this.freshNames()
    const options = names.slice(0, 100).map((n) => ({
      label: n.name,
      detail: n.path.split('/').slice(-2, -1).join('/'),
      apply: (view: EditorView, _c: unknown, from2: number, to: number) => {
        view.dispatch({ changes: { from: from2, to, insert: `${n.name}]]` } })
      },
      type: 'text',
    }))
    return { from, options, validFor: /^[^\[\]]*$/ }
  }

  mount(host: HTMLElement, dark: boolean) {
    this.dark = dark
    this.view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: '', extensions: this.stateExtensions(dark) }),
    })
  }

  /** 扩展集中定义：mount 与 loadState(fromJSON) 共用 */
  private stateExtensions(dark = this.dark) {
    return [
      basicSetup,
      EditorState.phrases.of({
        Find: '查找', Replace: '替换', next: '下一个', previous: '上一个', all: '全选匹配项',
        'match case': '区分大小写', regexp: '正则表达式', 'by word': '全字匹配',
        replace: '替换', 'replace all': '全部替换', close: '关闭',
        'current match': '当前匹配项', 'on line': '所在行',
        'replaced match on line $': '已替换第 $ 行的匹配项', 'replaced $ matches': '已替换 $ 处匹配项',
        'Go to line': '跳转到行', go: '跳转',
      }),
      editorMarkdown,
      frontmatterFold,
      EditorView.lineWrapping,
      markdownStyle,
      codeStyle,
      selectionInk,
      this.themeComp.of(dark ? oneDarkTheme : []),
      this.mutationComp.of(EditorState.readOnly.of(this.readOnly)),
      EditorState.transactionFilter.of(transaction => this.readOnly && transaction.docChanged ? [] : transaction),
      autocompletion({ override: [this.wikilinkCompletions] }),
      // list nesting / selection indent (after basicSetup so it takes precedence)
      keymap.of([
        { key: 'Tab', run: indentMore, shift: indentLess },
      ]),
      EditorView.domEventHandlers({
        paste: (event) => {
          const items = event.clipboardData?.items
          if (!items) return false
          for (const item of items) {
            if (item.type.startsWith('image/')) {
              const file = item.getAsFile()
              if (!file) continue
              event.preventDefault()
              void this.savePastedImage(file)
              return true
            }
          }
          return false
        },
      }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged || u.selectionSet || u.focusChanged) this.onCursorActivity?.(u.docChanged)
        if (u.docChanged && !this.loading) {
          this.setDirty(true)
          this.onDocChanged?.()
          this.scheduleSave()
        }
        if (u.docChanged || u.selectionSet) {
          this.reportStats()
          if (this.typewriter) this.centerCursor()
        }
      }),
    ]
  }

  setDarkTheme(dark: boolean) {
    if (dark === this.dark) return
    this.dark = dark
    this.view?.dispatch({ effects: this.themeComp.reconfigure(dark ? oneDarkTheme : []) })
  }

  /** Prevent edits while a file operation waits for the last write and changes its path. */
  setMutationLocked(locked: boolean) {
    this.mutationLocked = locked
    this.view?.dispatch({ effects: this.mutationComp.reconfigure(EditorState.readOnly.of(this.readOnly)) })
  }

  openFile(path: string, content: string, diskContent = content) {
    this.path = path
    this.diskContent = diskContent
    this.saveConflict = null
    this.lineEnding = content.includes('\r\n') ? '\r\n' : '\n'
    this.cancelSave()
    this.setDirty(false)
    this.loading = true
    try {
      this.view?.setState(EditorState.create({ doc: content, extensions: this.stateExtensions() }))
    } finally {
      this.loading = false
    }
    this.reportStats()
  }

  clear() {
    this.path = null
    this.saveConflict = null
    this.diskContent = ''
    this.cancelSave()
    this.setDirty(false)
    this.loading = true
    try {
      this.view?.setState(EditorState.create({ doc: '', extensions: this.stateExtensions() }))
    } finally {
      this.loading = false
    }
    this.onStatsChange?.('')
  }

  get currentPath() {
    return this.path
  }

  /** path changed underneath us (file renamed in the tree) */
  setPath(p: string) {
    this.path = p
  }

  /** typewriter scrolling: keep the cursor vertically centered after each edit */
  setTypewriter(on: boolean, recenter = true) {
    this.typewriter = on
    if (on && recenter) this.centerCursor()
  }

  /** 序列化当前编辑器状态（含撤销历史）——多标签切换保存用 */
  exportState(): unknown {
    return this.view ? { ...this.view.state.toJSON(sessionFields), lineEnding: this.lineEnding } : null
  }

  /** 恢复编辑器状态；JSON 为空时置空文档 */
  loadState(json: unknown, diskContent?: string): void {
    if (!this.view) return
    this.cancelSave()
    this.loading = true
    this.lineEnding = (json as { lineEnding?: string })?.lineEnding === '\r\n' ? '\r\n' : '\n'
    try {
      const state =
        json && typeof json === 'object'
          ? EditorState.fromJSON(json, { extensions: this.stateExtensions() }, sessionFields)
          : EditorState.create({ doc: '', extensions: this.stateExtensions() })
      this.view.setState(state)
      this.diskContent = diskContent ?? this.getContent()
      this.saveConflict = null
    } finally {
      this.loading = false
    }
    this.reportStats()
  }

  private typewriter = false

  private centerCursor() {
    const v = this.view
    if (!v) return
    const pos = v.state.selection.main.head
    v.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
  }

  // Count line endings without materializing a Markdown snapshot.
  get sourceLength() {
    const doc = this.view?.state.doc
    return doc ? doc.length + (this.lineEnding === '\r\n' ? doc.lines - 1 : 0) : 0
  }

  getContent(): string {
    return this.view?.state.doc.toString().replace(/\n/g, this.lineEnding) ?? ''
  }

  /** Tool edits are one ordinary transaction, preserving undo/redo. */
  replaceContent(content: string) {
    if (!this.view) return
    const state = this.view.state
    const edit = toolEdit(state.doc.toString(), content.replace(/\r\n?/g, '\n'))
    if (edit.from === edit.to && !edit.insert) return
    const changes = state.changes(edit)
    // Mapping a selection inside a replacement can invert its bounds. Collapse
    // touched ranges instead of leaving the new text selected for another tool.
    const ranges = state.selection.ranges.map(range => range.from < edit.to && range.to > edit.from
      ? EditorSelection.cursor(edit.from + edit.insert.length)
      : range.map(changes))
    this.view.dispatch({
      changes,
      selection: EditorSelection.create(ranges, state.selection.mainIndex),
      userEvent: 'input',
    })
  }
  sourceSelection() {
    const state = this.view?.state
    if (!state) return { from: 0, to: 0 }
    const offset = (p: number) => p + (this.lineEnding === '\r\n' ? state.doc.lineAt(p).number - 1 : 0)
    return { from: offset(state.selection.main.from), to: offset(state.selection.main.to) }
  }

  isDirty() {
    return this.dirty
  }

  setDirty(d: boolean) {
    if (this.dirty === d) return
    this.dirty = d
    this.onDirtyChange?.(d)
  }

  // ---- formatting actions (menu + shortcut entry points) ----
  toggleBold() {
    this.view && toggleWrap(this.view, '**')
    this.focus()
  }
  toggleItalic() {
    this.view && toggleWrap(this.view, '*')
    this.focus()
  }
  toggleInlineCode() {
    this.view && toggleWrap(this.view, '`')
    this.focus()
  }
  toggleCodeBlock() {
    this.view && toggleCodeBlock(this.view!)
    this.focus()
  }
  insertLink() {
    this.view && insertLink(this.view!)
    this.focus()
  }

  /** toggle a `- [ ]` / `- [x]` marker on the given 1-based source line */
  toggleTaskAtLine(n: number, checked: boolean) {
    const v = this.view
    if (!v || n < 1 || n > v.state.doc.lines) return
    const line = v.state.doc.line(n)
    const text = v.state.sliceDoc(line.from, line.to)
    const updated = checked ? text.replace(/\[[ ]?\]/, '[x]') : text.replace(/\[[xX]\]/, '[ ]')
    if (updated !== text) v.dispatch({ changes: { from: line.from, to: line.to, insert: updated } })
  }

  /** insert an image reference at the cursor */
  insertImageAtCursor(ref: string) {
    const v = this.view
    if (!v) return
    const sel = v.state.selection.main
    v.dispatch({ changes: { from: sel.from, to: sel.to, insert: `![](${ref})\n` } })
    this.focus()
  }

  /** 测试钩子：在光标处插入文本（走正常输入管线，可触发补全） */
  typeText(text: string): void {
    const v = this.view
    if (!v) return
    this.focus()
    v.dispatch(v.state.replaceSelection(text), { userEvent: 'input.type' })
  }

  private async savePastedImage(file: File) {
    const v = this.view
    if (!v || !this.path) return
    const path = this.path
    const dir = path.slice(0, path.lastIndexOf('/'))
    const ext = (file.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg')
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
    const rel = `assets/paste-${stamp}.${ext}`
    try {
      const base64 = await fileToBase64(file)
      await window.mdr.writeBinary(`${dir}/${rel}`, base64)
    } catch (err) {
      console.error('paste image save failed', err)
      return
    }
    if (this.path !== path || this.view !== v) return
    const pos = v.state.selection.main
    v.dispatch({ changes: { from: pos.from, to: pos.to, insert: `![](${encodeURI(rel)})` } })
  }

  private reportStats() {
    const v = this.view
    if (!v) return
    if (!this.path) {
      this.onStatsChange?.('')
      return
    }
    const sel = v.state.selection.main
    const line = v.state.doc.lineAt(sel.head)
    const chars = v.state.doc.toString().replace(/\s/g, '').length
    this.onStatsChange?.(`${chars} 字`, ` · 第 ${line.number} 行，第 ${sel.head - line.from + 1} 列`)
  }

  private cancelSave() {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
    }
  }

  private scheduleSave() {
    this.cancelSave()
    if (this.saveConflict) return
    this.saveTimer = window.setTimeout(() => {
      void this.saveNow().catch(error => { if (!(error instanceof SaveConflict)) console.error('Autosave failed', error) })
    }, AUTOSAVE_DELAY)
  }

  observeDiskContent(path: string, disk: string | null) {
    if (this.path !== path || !this.dirty || this.saving) return
    if (disk === this.getContent()) {
      this.diskContent = disk
      this.saveConflict = null
      this.cancelSave()
      this.setDirty(false)
    } else if (disk !== this.diskContent) {
      this.pauseForConflict(new SaveConflict(path, disk))
    } else if (this.saveConflict) {
      this.saveConflict = null
      this.onDirtyChange?.(true)
      this.scheduleSave()
    }
  }

  pauseForConflict(conflict: SaveConflict) {
    this.cancelSave()
    this.saveConflict = conflict
    this.onSaveError?.(conflict)
  }

  saveNow(reviewed?: SaveConflict): Promise<void> {
    if (reviewed && (reviewed.path !== this.path || reviewed.disk === null)) return Promise.reject(reviewed)
    if (this.saving) return this.saving
    if (!this.dirty || !this.path || !this.view) return Promise.resolve()
    this.cancelSave()
    const flush = async () => {
      while (this.dirty && this.path && this.view) {
        const path = this.path
        const content = this.getContent()
        const expected = reviewed ? reviewed.disk : this.diskContent
        await writeDraft(path, content, expected)
        if (this.path !== path) return
        this.diskContent = content
        reviewed = undefined
        this.saveConflict = null
        // A write must not mark later input or a different document as saved.
        if (this.path === path && this.getContent() === content) {
          this.setDirty(false)
          this.cancelSave()
        }
      }
    }
    // Avoid flashing a busy label on a fast local save. One indicator spans
    // the entire flush, including edits made while the first write is pending.
    const target = this.path
    const progress = window.setTimeout(() => {
      if (this.path === target && this.dirty) this.onSlowSave?.()
    }, 300)
    this.saving = flush().catch(error => {
      if (this.path !== target) throw error
      if (error instanceof SaveConflict && error.path === this.path) this.pauseForConflict(error)
      else this.onSaveError?.(error)
      throw error
    }).finally(() => {
      clearTimeout(progress)
      this.saving = null
    })
    return this.saving
  }

  lineAtTop(): number {
    const v = this.view
    if (!v) return 1
    const block = v.lineBlockAtHeight(v.scrollDOM.scrollTop + 8)
    return v.state.doc.lineAt(block.from).number
  }

  scrollToLine(n: number) {
    const v = this.view
    if (!v) return
    if (n === 1) {
      // Keep the editor's top padding in view as well as the first line.
      v.scrollDOM.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
    const line = v.state.doc.line(Math.max(1, Math.min(n, v.state.doc.lines)))
    const scroll = EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 4 })
    const header = frontmatterRange(v.state)
    v.dispatch({ effects: header && line.from > header.from && line.from < header.to ? [unfoldEffect.of(header), scroll] : scroll })
  }

  onScroll(cb: () => void) {
    this.view?.scrollDOM.addEventListener('scroll', cb, { passive: true })
  }

  focus() {
    this.view?.focus()
  }
}
