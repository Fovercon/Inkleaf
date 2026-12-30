import { readProperties, editProperties, type PropertyChange, type PropertyValue } from '../../shared/markdown-tools'
import { element, input, toolDialog } from './toolDialog'
import { lineDiff } from './lineDiff'

export { lineDiff } from './lineDiff'

export interface DocumentToolsContext {
  selection(): { from: number; to: number }
  selectionRect?(): { left: number; top: number; bottom: number } | null
  open(path: string, line?: number): Promise<unknown>
  edit(path: string, expected: string, next: string): Promise<void>
  path(): string | null
  root(): string | null
  content(): string
  save(): Promise<void>
  mutate<T>(operation: () => Promise<T>, paths: string[]): Promise<T>
}

export function renderLineDiff(pre: HTMLElement, version: string, current: string) {
  const text = lineDiff(version, current)
  pre.replaceChildren()
  pre.scrollTop = 0
  // A large-file excerpt contains unprefixed source, including literal + and − signs.
  if (!text.startsWith('原文')) { pre.textContent = text; return }
  for (const [index, line] of text.split('\n').entries()) {
    const kind = line.startsWith('+ ') ? 'added' : line.startsWith('− ') ? 'removed' : ''
    if (index) pre.append('\n')
    pre.append(kind ? element('span', line, kind) : line)
  }
}

export function openHistory(ctx: DocumentToolsContext) {
  const file = ctx.path(); if (!file) return
  const d = toolDialog('文档历史', true)
  d.dialog.classList.add('history-dialog')
  d.body.append(element('p', '历史仅保存在本机。恢复前，墨页会为当前文档保留一份快照。', 'tool-hint'))
  const settings = element('div', '', 'tool-row'), limit = input('每篇保留版本数', '100', 'number')
  limit.field.min = '2'; limit.field.max = '10000'; settings.append(limit.wrap)
  d.body.append(settings)
  const split = element('div', '', 'history-split'), list = element('div', '', 'history-list'), diff = element('pre', '', 'tool-diff')
  list.setAttribute('role', 'group'); list.setAttribute('aria-label', '历史版本')
  diff.setAttribute('aria-label', '历史版本与当前文档的差异'); diff.tabIndex = 0
  split.append(list, diff); d.body.append(split)
  let expected = '', selected = ''
  const refresh = async () => {
    const state = await window.mdr.historyList(file); expected = state.current; limit.field.value = String(state.limit)
    selected = ''; restore.hidden = true; list.replaceChildren()
    diff.textContent = state.entries.length ? '选择左侧的版本，查看它与当前文档的差异。' : '暂无历史版本。可以点击“手动快照”保存当前内容。'
    for (const entry of state.entries) {
      const b = d.button('', async () => {
        const version = await window.mdr.historyVersion(file, entry.id); selected = entry.id
        list.querySelectorAll('button').forEach(el => {
          el.classList.toggle('selected', el === b)
          el.setAttribute('aria-pressed', String(el === b))
        })
        renderLineDiff(diff, version.content, expected)
        restore.hidden = version.content === expected
        d.status.textContent = restore.hidden ? '此版本与当前内容相同。' : '− 为历史内容，+ 为当前内容。'
      }, list)
      b.setAttribute('aria-pressed', 'false')
      b.append(element('strong', new Date(entry.at).toLocaleString()), element('small', `${entry.reason} · ${entry.bytes.toLocaleString()} 字节`))
    }
    d.status.textContent = `${state.entries.length} 个不同内容的版本。− 为历史内容，+ 为当前内容。`
  }
  d.button('保存数量', async () => {
    if (!await window.mdr.confirm({ title: '更改历史保留数量', message: '超出数量的旧版本会在下次记录时移除。', okLabel: '保存设置' })) return
    await window.mdr.historyLimit(Number(limit.field.value)); await refresh()
  }, settings)
  d.button('手动快照', async () => { await ctx.save(); await window.mdr.historyCapture(file); await refresh() })
  const restore = d.button('恢复所选版本', async () => {
    if (!selected) throw new Error('请先选择一个历史版本')
    if (!await window.mdr.confirm({ title: '恢复历史版本', message: '恢复前会保留当前内容的快照。', okLabel: '恢复' })) return
    await ctx.mutate(() => window.mdr.historyRestore(file, selected, expected), [file]); await refresh()
    d.status.textContent = '已恢复；恢复前内容也在历史中。'
  })
  restore.className = 'tool-primary'
  restore.hidden = true
  void d.run(async () => { await ctx.save(); await refresh() })
}

export function openProperties(ctx: DocumentToolsContext) {
  const file = ctx.path(); if (!file) return
  const expected = ctx.content(), d = toolDialog('文档属性', true)
  d.dialog.classList.add('properties-dialog')
  d.body.append(element('p', '更改标题会保留文件名。列表每行一项，复杂属性请在源码中编辑。', 'tool-hint'))
  const rows: Array<{ key: HTMLInputElement; type: HTMLSelectElement; value: HTMLTextAreaElement; deleted: boolean; original?: string; existed: boolean }> = []
  const fields = element('div'); d.body.append(fields)
  const add = (key = '', value: unknown = '', existed = false) => {
    const row = element('div', '', 'tool-row'), keyInput = input('属性名', key)
    const type = element('select')
    for (const [v, label] of [['string', '文本'], ['number', '数字'], ['boolean', '布尔'], ['null', '空值'], ['list', '文本列表']]) { const o = element('option', label); o.value = v; type.append(o) }
    type.value = Array.isArray(value) ? 'list' : value === null ? 'null' : typeof value
    const textarea = element('textarea'); textarea.rows = 2
    textarea.value = Array.isArray(value) ? value.join('\n') : value === null ? '' : String(value)
    const entry = { key: keyInput.field, type, value: textarea, deleted: false, original: existed ? key : undefined, existed }; rows.push(entry)
    const kind = element('label', '类型', 'tool-field'), content = element('label', '属性值', 'tool-field')
    kind.append(type); content.append(textarea)
    row.append(keyInput.wrap, kind, content)
    const remove = d.button('删除属性', () => { entry.deleted = true; row.remove() }, row)
    const labelFields = () => {
      const name = keyInput.field.value.trim() || '新属性'
      type.setAttribute('aria-label', name + ' 类型')
      textarea.setAttribute('aria-label', name === '新属性' ? '新属性值' : name)
      remove.setAttribute('aria-label', '删除属性 ' + name)
    }
    keyInput.field.oninput = labelFields; labelFields()
    fields.append(row)
    return keyInput.field
  }
  void d.run(() => {
    const properties = readProperties(expected)
    for (const key of ['title', 'date', 'tags']) {
      if (!properties.some(p => p.key === key)) add(key, key === 'tags' ? [] : '')
    }
    for (const p of properties) {
      if (p.editable) add(p.key, p.value, true)
      else d.body.append(element('p', `${p.key} · 复杂属性，保持原样`, 'tool-hint'))
    }
    d.button('添加属性', () => add().focus())
    d.button('保存属性', async () => {
      const changes: PropertyChange[] = [], keys = new Set<string>()
      for (const r of rows) {
        if (r.deleted) { if (r.original) changes.push({ key: r.original, remove: true }); continue }
        const key = r.key.value.trim(), raw = r.value.value
        if (!key && !raw) continue
        if (keys.has(key)) throw new Error('属性名不能重复'); keys.add(key)
        if (!r.existed && !raw && r.type.value !== 'null') continue
        let value: PropertyValue = raw
        if (r.type.value === 'number') { if (!raw.trim() || !Number.isFinite(Number(raw))) throw new Error(`${key} 须为数字`); value = Number(raw) }
        if (r.type.value === 'boolean') { if (!['true', 'false'].includes(raw)) throw new Error(`${key} 须为 true 或 false`); value = raw === 'true' }
        if (r.type.value === 'null') value = null
        if (r.type.value === 'list') value = [...new Set(raw.split('\n').map(v => v.trim()).filter(Boolean))]
        if (r.original && r.original !== key) changes.push({ key: r.original, remove: true })
        changes.push({ key, value })
      }
      const updated = editProperties(expected, changes)
      await ctx.edit(file, expected, updated); d.dialog.close()
    }).classList.add('tool-primary')
  })
}
