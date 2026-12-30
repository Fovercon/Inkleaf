import '../styles/searchTools.css'
import { element, input, toolDialog, type ToolDialog } from './toolDialog'
import { renderLineDiff, type DocumentToolsContext } from './documentTools'
import type { BatchPreview, SearchMatch, SearchOptions } from '../../shared/knowledge'
import { searchSnippet } from './searchResult'

/** Render only the first diff eagerly. The main process owns the prepared
 * changes. The checkboxes are the only source for both counts and writes. */
function showBatch(d: ToolDialog, preview: BatchPreview, ctx: DocumentToolsContext, tags = false) {
  const box = element('section', '', 'batch-preview')
  const header = element('div', '', 'batch-summary')
  const hint = element('p', preview.files.length ? '关闭不会写入。' : '没有需要修改的内容。', 'tool-hint')
  const all = element('button', '全选'), none = element('button', '取消全选')
  header.append(hint)
  if (preview.files.length) header.append(all, none)
  box.append(header)

  const rows = preview.files.map((file, i) => {
    const row = element('div', '', 'batch-row')
    const check = element('input')
    check.type = 'checkbox'
    check.checked = true
    check.setAttribute('aria-label', '修改 ' + file.path)
    check.onchange = updateScope
    const details = element('details'), summary = element('summary')
    const path = file.path.slice(preview.root.length + 1)
    summary.append(document.createTextNode(path), element('span', file.count + ' 处'))
    details.append(summary)
    function render() {
      if (!details.open || details.querySelector('pre')) return
      const diff = element('pre', '', 'tool-diff')
      diff.setAttribute('aria-label', path + ' 的修改对比')
      diff.tabIndex = 0
      renderLineDiff(diff, file.before, file.after)
      details.append(diff)
    }
    if (i === 0) {
      details.open = true
      render()
    }
    details.ontoggle = render
    row.append(check, details)
    box.append(row)
    return { file, check }
  })

  const selected = () => rows.filter(row => row.check.checked).map(row => row.file)
  const apply = d.button('', async () => {
    const paths = selected().map(file => file.path)
    if (!paths.length || !box.isConnected) return
    const result = await ctx.mutate(() => window.mdr.batchApply(preview.id, paths), paths)
    box.replaceChildren(element('h3', '完成 ' + result.completed.length + ' 个文件'))
    const report = element('pre', [
      ...result.completed.map(p => '已完成：' + p),
      ...(result.failed ? ['失败：' + result.failed.path + '\n' + result.failed.error] : []),
      ...result.pending.map(p => '未处理：' + p),
    ].join('\n'), 'tool-diff')
    box.append(report)
    d.status.textContent = result.failed ? '操作已停止。已完成文件可从文档历史恢复，其余文件请重新预览。' : '修改已保存，旧内容可从文档历史恢复。'
  }, header)
  apply.className = 'tool-primary batch-apply'
  apply.setAttribute('aria-live', 'polite')
  function updateScope() {
    const files = selected()
    const count = files.reduce((total, file) => total + file.count, 0)
    const scope = files.length + ' 个文件中的 ' + count + ' 处'
    apply.textContent = tags ? '修改 ' + scope + '标签' : '替换 ' + scope
    apply.disabled = !files.length
    all.disabled = files.length === rows.length
    none.disabled = !files.length
  }
  function setChecked(value: boolean) {
    for (const row of rows) row.check.checked = value
    updateScope()
  }
  all.onclick = () => setChecked(true)
  none.onclick = () => setChecked(false)
  updateScope()
  d.body.append(box)
  // Move keyboard focus to a safe review control, never to the write action.
  const reveal = () => box.scrollIntoView({ block: 'start' })
  reveal()
  const first = rows[0]?.check
  if (first) {
    first.focus({ preventScroll: true })
    // Reflowing the form onto a second row can push the entire diff below
    // the fold. Stop following the first row as soon as the user moves on.
    const resize = new ResizeObserver(reveal)
    resize.observe(d.body)
    first.addEventListener('blur', () => resize.disconnect(), { once: true })
  }
}

export function openAdvancedSearch(ctx: DocumentToolsContext, openHit: (hit: SearchMatch) => Promise<void>, initialQuery = '') {
  if (!ctx.root()) return
  const d = toolDialog('书库搜索与替换', true), form = element('div', '', 'tool-row')
  const fields = {
    query: input('搜索内容', initialQuery), path: input('路径包含'), tag: input('标签（含子标签）'),
    propertyKey: input('属性名'), propertyValue: input('属性值（可选）'), replacement: input('替换为'),
  }
  Object.values(fields).forEach(f => form.append(f.wrap)); d.body.append(form)
  const optionsRow = element('div', '', 'tool-row'), flags = new Map<string, HTMLInputElement>()
  for (const [key, title] of [['caseSensitive', '区分大小写'], ['wholeWord', '全字匹配'], ['regex', '正则表达式']]) {
    const label = element('label'), field = element('input'); field.type = 'checkbox'; field.setAttribute('aria-label', title)
    label.append(field, document.createTextNode(' ' + title)); optionsRow.append(label); flags.set(key, field)
  }
  d.body.append(optionsRow, element('p', '过滤条件同时生效。路径按相对路径包含匹配；正则替换支持 $1、$2 等捕获组。全字以字母、数字和下划线划界。', 'tool-hint'))
  const results = element('div', '', 'search-results'); d.body.append(results)
  const invalidate = () => d.body.querySelector('.batch-preview')?.remove()
  form.addEventListener('input', invalidate); optionsRow.addEventListener('input', invalidate)
  const options = (): SearchOptions => ({ query: fields.query.field.value, path: fields.path.field.value.trim(), tag: fields.tag.field.value.trim().replace(/^#/, ''), propertyKey: fields.propertyKey.field.value.trim(), propertyValue: fields.propertyValue.field.value, ...Object.fromEntries([...flags].map(([k, v]) => [k, v.checked])) })
  const search = async () => {
    invalidate(); await ctx.save(); const result = await window.mdr.advancedSearch(options()); results.replaceChildren()
    for (const match of result.matches) {
      const b = d.button('', () => {
        d.dialog.addEventListener('close', () => void openHit(match), { once: true })
        d.dialog.close()
      }, results)
      b.className = 'search-hit'
      const location = match.path.slice(ctx.root()!.length + 1) + ':' + match.line + (match.range ? ':' + match.range.column : '')
      b.append(element('span', location, 'search-hit-location'), searchSnippet(match))
    }
    d.status.textContent = `${result.files} 篇文档，${result.total} 处匹配${result.truncated ? '；仅显示前 1000 条，请缩小范围' : ''}`
    if (!result.files) d.status.textContent += '。请尝试其他关键词或放宽筛选条件。'
  }
  d.button('搜索', search)
  fields.query.field.addEventListener('keydown', async event => {
    if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    if (event.repeat) return
    await d.run(search)
    // The busy state temporarily disables inputs, which can drop keyboard focus.
    if (d.dialog.open && document.activeElement === document.body) fields.query.field.focus({ preventScroll: true })
  })
  d.button('预览替换', async () => {
    invalidate()
    await ctx.save(); const preview = await window.mdr.replacePreview(options(), fields.replacement.field.value)
    results.replaceChildren(); showBatch(d, preview, ctx)
  })
  if (initialQuery) void d.run(search)
}

export function openTagRename(ctx: DocumentToolsContext, initial = '') {
  if (!ctx.root()) return
  const d = toolDialog('标签批量改名', true), from = input('原标签', initial), to = input('新标签')
  const invalidate = () => d.body.querySelector('.batch-preview')?.remove()
  for (const field of [from.field, to.field]) field.addEventListener('input', invalidate)
  d.body.append(from.wrap, to.wrap, element('p', '同时处理精确标签及其子层级。代码、链接和普通文字保持原样。', 'tool-hint'))
  d.button('预览改名', async () => {
    invalidate()
    await ctx.save()
    const preview = await window.mdr.tagPreview(from.field.value.trim().replace(/^#/, ''), to.field.value.trim().replace(/^#/, ''))
    showBatch(d, preview, ctx, true)
  })
}
