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
  const d = toolDialog('书库搜索与替换', true)
  d.dialog.classList.add('library-search')
  d.footer.prepend(d.status)
  const form = element('div', '', 'library-search-form')
  const queryRow = element('div', '', 'library-query')
  const query = element('input')
  query.setAttribute('aria-label', '搜索内容')
  query.value = initialQuery
  query.placeholder = '输入关键词，按 Enter 搜索'
  const label = element('label')
  label.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-search"/></svg>'
  label.append(query)
  queryRow.append(label)

  const tools = element('div', '', 'search-controls')
  const filters = element('section', '', 'search-filters')
  const replacement = element('section', '', 'search-replacement')
  const results = element('div', '', 'search-results')
  form.append(queryRow, tools, filters, replacement)
  d.body.append(form, results)

  const path = input('路径包含'), tag = input('标签（含子标签）')
  const key = input('属性名'), value = input('属性值（可选）')
  const fields = [path, tag, key, value]
  const grid = element('div', '', 'search-fields')
  grid.append(...fields.map(f => f.wrap))
  const optionsRow = element('div', '', 'search-flags')
  const flags = new Map<string, HTMLInputElement>()
  for (const [name, title] of [['caseSensitive', '区分大小写'], ['wholeWord', '全字匹配'], ['regex', '正则表达式']]) {
    const option = element('label'), field = element('input')
    field.type = 'checkbox'
    field.setAttribute('aria-label', title)
    option.append(field, title)
    optionsRow.append(option)
    flags.set(name, field)
  }
  filters.append(grid, optionsRow, element('p', '筛选条件同时生效。路径相对于书库，全字以字母、数字和下划线划界。', 'tool-hint'))

  const replace = input('替换为')
  replace.field.placeholder = '留空将删除匹配内容'
  const replaceRow = element('div', '', 'search-replace-row')
  const captures = element('p', '正则替换可用 $1、$2 等引用捕获组。', 'tool-hint')
  replaceRow.append(replace.wrap)
  replacement.append(replaceRow, captures)

  function disclosure(title: string, panel: HTMLElement) {
    const toggle = element('button', title, 'search-disclosure')
    panel.id = panel.className
    panel.setAttribute('aria-label', title)
    panel.hidden = true
    toggle.setAttribute('aria-controls', panel.id)
    toggle.setAttribute('aria-expanded', 'false')
    toggle.onclick = () => {
      panel.hidden = !panel.hidden
      toggle.setAttribute('aria-expanded', String(!panel.hidden))
      updateControls()
    }
    tools.append(toggle)
    return toggle
  }
  const filterToggle = disclosure('筛选', filters)
  disclosure('替换', replacement)
  const summary = element('span', '', 'search-summary')
  const clear = element('button', '清空筛选', 'search-clear')
  tools.append(summary, clear)
  const options = (): SearchOptions => ({
    query: query.value, path: path.field.value.trim(), tag: tag.field.value.trim().replace(/^#/, ''),
    propertyKey: key.field.value.trim(), propertyValue: value.field.value,
    ...Object.fromEntries([...flags].map(([k, v]) => [k, v.checked])),
  })

  function updateControls() {
    const o = options()
    const active: string[] = []
    if (o.path) active.push('路径含 ' + o.path)
    if (o.tag) active.push('#' + o.tag)
    if (o.propertyKey) active.push(o.propertyKey + (o.propertyValue ? ' = ' + o.propertyValue : ''))
    else if (o.propertyValue) active.push('属性值未生效，请填写属性名')
    for (const field of flags.values()) if (field.checked) active.push(field.getAttribute('aria-label')!)
    const short = (part: string) => part.length > 32 ? Array.from(part).slice(0, 30).join('') + '…' : part
    summary.textContent = filters.hidden ? active.map(short).join(' · ') : ''
    summary.title = active.join(' · ')
    summary.hidden = !summary.textContent
    clear.hidden = !active.length
    captures.hidden = !o.regex || replacement.hidden
    const preview = d.body.querySelector<HTMLElement>('.batch-preview')
    if (preview) preview.hidden = replacement.hidden
  }

  const invalidate = () => d.body.querySelector('.batch-preview')?.remove()
  function changed() {
    invalidate()
    d.status.classList.remove('error')
    d.status.textContent = results.childElementCount ? '条件已更改，列表仍显示上次搜索结果。' : ''
    updateControls()
  }
  form.addEventListener('input', event => {
    if (event.target === replace.field) invalidate()
    else changed()
  })
  clear.onclick = () => {
    for (const { field } of fields) field.value = ''
    for (const flag of flags.values()) flag.checked = false
    changed()
    filterToggle.focus({ preventScroll: true })
  }
  updateControls()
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
  d.button('搜索', search, queryRow).className = 'tool-primary'
  query.addEventListener('keydown', async event => {
    if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    if (event.repeat) return
    await d.run(search)
    // The busy state temporarily disables inputs, which can drop keyboard focus.
    if (d.dialog.open && document.activeElement === document.body) query.focus({ preventScroll: true })
  })
  d.button('预览替换', async () => {
    invalidate()
    await ctx.save(); const preview = await window.mdr.replacePreview(options(), replace.field.value)
    results.replaceChildren(); showBatch(d, preview, ctx)
  }, replaceRow)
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
