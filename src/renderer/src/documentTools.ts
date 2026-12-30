import { baseName } from './util'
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

// A save and the automatic snapshot on open often happen in the same second.
// Show fractional seconds only where they disambiguate the displayed time.
function historyStamps(entries: { at: string }[]) {
  const clock = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
  const dates = entries.map(entry => new Date(entry.at))
  const stamps = dates.map(date => Number.isFinite(date.getTime()) ? clock.format(date) : '')
  const seen = new Set<string>(), repeated = new Set<string>()
  for (const stamp of stamps) {
    if (seen.has(stamp)) repeated.add(stamp)
    seen.add(stamp)
  }
  return stamps.map((stamp, i) => {
    if (!stamp) return '时间未知'
    return repeated.has(stamp) ? stamp + '.' + String(dates[i].getMilliseconds()).padStart(3, '0') : stamp
  })
}

export function openHistory(ctx: DocumentToolsContext) {
  const file = ctx.path(); if (!file) return
  const d = toolDialog('文档历史', true)
  d.dialog.classList.add('history-dialog')
  const name = baseName(file)
  d.body.append(element('p', '历史仅保存在本机。恢复前，墨页会为当前文档保留一份快照。', 'tool-hint'))
  const settings = element('div', '', 'tool-row'), limit = input('每篇保留版本数', '100', 'number')
  limit.field.min = '2'; limit.field.max = '10000'; settings.append(limit.wrap)
  d.body.append(settings)
  const split = element('div', '', 'history-split'), list = element('div', '', 'history-list')
  const comparison = element('section', '', 'history-comparison')
  const title = element('h3'), legend = element('p', '', 'tool-hint'), diff = element('pre', '', 'tool-diff')
  list.setAttribute('role', 'group'); list.setAttribute('aria-label', '历史快照')
  title.id = 'history-heading'; title.setAttribute('aria-live', 'polite')
  diff.setAttribute('aria-labelledby', title.id); diff.tabIndex = 0
  comparison.append(title, legend, diff)
  split.append(list, comparison); d.body.append(split)
  let request = 0
  let selected: { id: string; stamp: string; expected: string } | undefined
  const refresh = async () => {
    request++
    selected = undefined
    restore.hidden = true
    const { entries, limit: count, current } = await window.mdr.historyList(file)
    limit.field.value = String(count)
    list.replaceChildren()
    title.textContent = '当前内容'
    legend.textContent = name
    diff.removeAttribute('aria-busy')
    diff.scrollTop = 0
    diff.textContent = current.length > 4096 ? current.slice(0, 4096) + '\n…（仅显示开头）' : current || '（空文档）'
    const stamps = historyStamps(entries)
    for (const [i, entry] of entries.entries()) {
      const stamp = stamps[i]
      const b = element('button'), time = element('time', stamp)
      b.setAttribute('aria-pressed', 'false')
      time.dateTime = entry.at
      b.append(time, element('small', `${entry.reason} · ${entry.bytes.toLocaleString()} 字节`))
      if (entry.matchesCurrent) b.append(element('span', '与当前内容相同', 'history-same'))
      list.append(b)
      // Reading a version is independent of the modal write lock. Keep the
      // list usable and ignore a slower reply after a new choice or refresh.
      b.onclick = async () => {
        const token = ++request
        selected = undefined
        restore.hidden = true
        list.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false')
        b.setAttribute('aria-pressed', 'true')
        d.status.classList.remove('error')
        d.status.textContent = ''
        title.textContent = '已选快照 · ' + stamp
        legend.textContent = ''
        diff.setAttribute('aria-busy', 'true')
        diff.textContent = '正在读取快照…'
        try {
          const version = await window.mdr.historyVersion(file, entry.id)
          if (!d.dialog.open || token !== request) return
          renderLineDiff(diff, version.content, current)
          if (version.content === current) {
            legend.textContent = '此快照与当前内容相同，无需恢复。'
          } else {
            legend.textContent = '− 为历史内容，+ 为当前内容。'
            selected = { id: entry.id, stamp, expected: current }
            restore.hidden = false
          }
          if (matchMedia('(max-width: 650px)').matches) comparison.scrollIntoView({ block: 'nearest' })
        } catch (error) {
          if (token !== request) return
          diff.textContent = '无法显示此快照。'
          d.status.classList.add('error')
          d.status.textContent = error instanceof Error ? error.message : String(error)
        } finally {
          if (token === request) diff.removeAttribute('aria-busy')
        }
      }
    }
    d.status.textContent = entries.length ? `共 ${entries.length} 份快照。选择快照，查看它与当前文档的差异。` : '暂无快照。点击“手动快照”保存当前内容。'
  }
  d.button('保存数量', async () => {
    if (!await window.mdr.confirm({ title: '更改历史保留数量', message: '超出数量的旧版本会在下次记录时移除。', okLabel: '保存设置' })) return
    await window.mdr.historyLimit(Number(limit.field.value)); await refresh()
  }, settings)
  d.button('手动快照', async () => { await ctx.save(); await window.mdr.historyCapture(file); await refresh() })
  const restore = d.button('恢复所选版本', async () => {
    const target = selected
    if (!target) throw new Error('请先选择一个历史版本')
    const message = `将“${name}”恢复到 ${target.stamp} 的版本？\n恢复前会保留当前内容的快照。`
    if (!await window.mdr.confirm({ title: '恢复历史版本', message, okLabel: '恢复' })) return
    await ctx.mutate(() => window.mdr.historyRestore(file, target.id, target.expected), [file]); await refresh()
    d.status.textContent = '已恢复。恢复前的内容也在历史中。'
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
