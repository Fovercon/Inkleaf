import '../styles/toolMenu.css'
import { themes } from '../../shared/themes'
import { getCommand, runCommand } from './commands'
import { openSelectionAction, selectionActionEnabled } from './modelReader'
import { formatShortcut } from './platform'
import { runtime } from './state'
import { element, toolPicker } from './toolDialog'

type Tool = [id: string, icon: string, key?: string, ...aliases: string[]]

function icon(name: string) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', '#i-' + name)
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
}

export function openDocumentTools() {
  // The native menu can still dispatch its shortcut over another modal.
  if (document.querySelector('dialog[open]:not(.tool-menu-dialog), #pc-overlay.visible, .ink-update-overlay:not([hidden]), body.lb-open')) return
  const existing = document.querySelector<HTMLInputElement>('dialog.tool-menu-dialog[open] .tool-search input')
  if (existing) { existing.focus(); return }
  const d = toolPicker('创作与知识工具')
  d.dialog.classList.add('tool-menu-dialog')
  d.body.classList.add('tool-menu')
  d.body.id = 'tool-results'

  const field = element('label', '', 'tool-search')
  const search = element('input')
  search.type = 'search'
  search.autocomplete = 'off'
  search.spellcheck = false
  search.placeholder = '按名称、类别或快捷键搜索，如导出、切换主题'
  search.setAttribute('aria-label', '搜索工具')
  search.setAttribute('aria-controls', d.body.id)
  field.append(icon('search'), search)
  d.body.before(field)
  d.footer.classList.add('palette-keys')
  d.footer.id = 'tool-shortcuts'
  d.footer.innerHTML = `
    <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
    <span><kbd>Enter</kbd> 执行</span>
    <span><kbd>Esc</kbd> 关闭</span>`
  search.setAttribute('aria-describedby', d.footer.id)

  function section(title: string) {
    const group = element('section')
    group.setAttribute('aria-label', title)
    group.append(element('h3', title))
    return group
  }
  function commands(title: string, tools: Tool[], documentOnly = false) {
    const group = section(title)
    for (const [id, glyph, key, ...aliases] of tools) {
      const command = getCommand(id)
      if (!command) continue
      const title = command.title.replace(/…$/, '')
      const label = title.split(/[：（]/, 1)[0]
      const button = d.button(label, () => {
        if (documentOnly && !runtime.currentFile) return
        d.dialog.close()
        runCommand(id)
      }, group)
      button.prepend(icon(glyph))
      button.dataset.command = id
      if (title !== label) aliases.push(title)
      if (aliases.length) button.dataset.alias = aliases.join(' ')
      if (key) {
        button.dataset.accelerator = formatShortcut('CmdOrCtrl+' + key)
        button.setAttribute('aria-label', label)
        button.setAttribute('aria-keyshortcuts', (window.mdr.platform === 'darwin' ? 'Meta+' : 'Control+') + key)
        button.dataset.key = (window.mdr.platform === 'darwin' ? 'Cmd+' : 'Ctrl+') + key
      }
      button.disabled = (documentOnly && !runtime.currentFile) || command.when?.() === false
    }
    return group
  }
  const selections = section('选文工具')
  d.body.append(
    commands('文档与写作', [
      ['document-history', 'history'], ['document-properties', 'settings'], ['templates', 'file'], ['daily-note', 'calendar'],
      ['insert-toc', 'outline'], ['edit-table', 'table'], ['edit-image', 'image'], ['edit-link', 'link'],
    ]),
    commands('书库与工作区', [
      ['advanced-search', 'search', 'Shift+F', '全文搜索', '全文查找', '书库查找', '查找替换', '查找与替换'],
      ['rename-tag', 'tag'], ['recent-libraries', 'folder-open'],
      ['workspace-layouts', 'layout'], ['daily-settings', 'settings'],
    ]),
    selections,
  )
  const selectionButtons = [
    ['explain', 'chat', '解释选中文字', '启用 AI 问询…'],
    ['translate', 'translate', '翻译选中文字', '启用划词翻译…'],
    ['summarize', 'outline', '总结选中文字', ''],
  ] as const
  for (const [action, glyph, activeLabel, inactiveLabel] of selectionButtons) {
    const enabled = selectionActionEnabled(action)
    const label = enabled ? activeLabel : inactiveLabel
    if (label) {
      const button = d.button(label, () => {
        if (!runtime.currentFile && selectionActionEnabled(action)) return
        d.dialog.close()
        openSelectionAction(action)
      }, selections)
      button.prepend(icon(glyph))
      button.disabled = enabled && !runtime.currentFile
    }
  }

  // Only expose these built-ins when searching. Plugin registrations and
  // destructive commands must not become executable through free text.
  const extra = [
    commands('文件', [
      ['open-file', 'file', 'O'], ['open-folder', 'folder', 'Shift+O', '打开书库'], ['new-file', 'plus', 'N'],
      ['quick-switch', 'switch', 'P'], ['new-tab', 'layout-write', 'T'], ['go-home', 'home', 'Shift+H'],
      ['export-pdf', 'export', 'Shift+P', '导出PDF'], ['export-html', 'export', 'Shift+E', '导出HTML'],
    ]),
    commands('面板', [
      ['toggle-sidebar', 'sidebar', '\\'], ['toggle-editor', 'edit', '1'], ['toggle-preview', 'book', '2', '切换阅读面板'],
      ['toggle-outline', 'outline', '3'], ['toggle-backlink', 'link', '4', '反链'],
    ], true),
    commands('阅读与写作模式', [['toggle-focus', 'focus', 'Shift+D'], ['toggle-typewriter', 'edit', 'Shift+T']], true),
    commands('字号', [['zoom-in', 'typeset', '='], ['zoom-out', 'typeset', '-'], ['zoom-reset', 'typeset', '0']], true),
    commands('应用设置', [['reading-settings', 'typeset'], ['model-settings', 'chat'], ['diagram-settings', 'image'], ['plugins', 'plugins']]),
    commands('切换主题', themes.map(({ id }) => ['theme-' + id, 'theme'])),
  ]
  let available: HTMLButtonElement[] = []
  let restoreOrder: (() => void) | undefined
  function filter() {
    restoreOrder?.()
    restoreOrder = undefined
    const query = search.value.toLowerCase().trim()
    d.body.classList.toggle('is-filtered', !!query)
    if (query && !extra[0].isConnected) d.body.prepend(...extra)
    if (!query) for (const group of extra) group.remove()
    const terms = query.split(/\s+/)
    let exact: HTMLButtonElement | undefined
    let matches = 0
    for (const group of d.body.querySelectorAll('section')) {
      const category = group.querySelector('h3')!.textContent
      let visible = false
      for (const button of group.querySelectorAll('button')) {
        const text = [category, button.textContent, button.dataset.alias].join(' ').toLowerCase()
        // Match shortcuts as a whole. A search for ⌘O must not also offer ⇧⌘O.
        const { accelerator, key } = button.dataset
        button.hidden = !terms.every(term => text.includes(term) || term === accelerator?.toLowerCase() || term === key?.toLowerCase())
        button.classList.remove('tool-first')
        if (button.hidden) continue
        visible = true
        matches++
        if (button.textContent.toLowerCase() === query) exact ??= button
      }
      group.hidden = !visible
    }
    // Keep the exact title with its category and use the same order for Tab,
    // arrow keys and Enter. Restore the original grouping on the next input.
    if (exact && matches > 1) {
      const group = exact.parentElement!
      const nextGroup = group.nextSibling, nextButton = exact.nextSibling
      d.body.prepend(group)
      group.querySelector('h3')!.after(exact)
      restoreOrder = () => {
        d.body.insertBefore(group, nextGroup)
        group.insertBefore(exact, nextButton)
      }
    }
    available = [...d.body.querySelectorAll<HTMLButtonElement>('button:enabled:not([hidden])')]
    available[0]?.classList.add('tool-first')
    d.status.textContent = !matches ? '未找到匹配的工具' : !available.length ? '请先打开文档或书库，再使用这些工具。' : ''
    d.body.scrollTop = 0
  }

  search.addEventListener('input', filter)
  d.dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    // The native search field otherwise consumes Escape to clear its value.
    if (event.target === search && event.key === 'Escape') {
      event.preventDefault()
      d.dialog.close()
      return
    }
    if (event.target === search && event.key === 'Enter') {
      event.preventDefault()
      available[0]?.click()
      return
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const controls = [search, ...available]
    const index = controls.findIndex(control => control === event.target)
    if (index < 0) return
    event.preventDefault()
    controls[(index + (event.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length].focus()
  })
  filter()
  search.focus()
}
