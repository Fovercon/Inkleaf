import '../styles/toolMenu.css'
import { themes } from '../../shared/themes'
import { getCommand, runCommand } from './commands'
import { openSelectionAction, selectionActionEnabled } from './modelReader'
import { formatShortcut } from './platform'
import { runtime } from './state'
import { element, toolDialog } from './toolDialog'

type Tool = string | [id: string, key: string, alias?: string]

export function openDocumentTools() {
  // The native menu can still dispatch its shortcut over another modal.
  if (document.querySelector('dialog[open]:not(.tool-menu-dialog), #pc-overlay.visible, .ink-update-overlay:not([hidden]), body.lb-open')) return
  const existing = document.querySelector<HTMLInputElement>('dialog.tool-menu-dialog[open] .tool-search input')
  if (existing) { existing.focus(); return }
  const d = toolDialog('创作与知识工具')
  d.dialog.classList.add('tool-menu-dialog')
  d.body.classList.add('tool-menu')

  const field = element('label', '', 'tool-search')
  field.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-search"/></svg>'
  const search = element('input')
  search.type = 'search'
  search.autocomplete = 'off'
  search.spellcheck = false
  search.placeholder = '搜索工具和操作，如打开文件、导出、切换主题'
  search.setAttribute('aria-label', '搜索工具')
  field.append(search)
  d.body.before(field)
  const keys = element('span', '', 'tool-hint')
  keys.innerHTML = '<kbd>↑</kbd> <kbd>↓</kbd> 选择　<kbd>Enter</kbd> 执行'
  d.footer.prepend(keys)

  function section(title: string) {
    const group = element('section')
    group.append(element('h3', title))
    return group
  }
  function commands(title: string, tools: Tool[], documentOnly = false) {
    const group = section(title)
    for (const tool of tools) {
      const [id, key, alias] = typeof tool === 'string' ? [tool] : tool
      const command = getCommand(id)
      if (!command) continue
      const title = command.title.replace(/…$/, '')
      const label = title.split(/[：（]/, 1)[0]
      const button = d.button(label, () => {
        if (documentOnly && !runtime.currentFile) return
        d.dialog.close()
        runCommand(id)
      }, group)
      button.dataset.command = id
      if (alias || title !== label) button.dataset.alias = alias ?? title
      if (key) {
        button.dataset.accelerator = formatShortcut('CmdOrCtrl+' + key)
        button.setAttribute('aria-label', label)
        button.setAttribute('aria-keyshortcuts', (window.mdr.platform === 'darwin' ? 'Meta+' : 'Control+') + key)
      }
      button.disabled = (documentOnly && !runtime.currentFile) || command.when?.() === false
    }
    return group
  }
  const selections = section('选文工具')
  d.body.append(
    commands('文档与写作', ['document-history', 'document-properties', 'templates', 'daily-note', 'insert-toc', 'edit-table', 'edit-image', 'edit-link']),
    commands('书库与工作区', [['advanced-search', 'Shift+F', '全文搜索'], 'rename-tag', 'recent-libraries', 'workspace-layouts', 'daily-settings']),
    selections,
  )
  const selectionButtons = [
    ['explain', '解释选中文字', '启用 AI 问询…'],
    ['translate', '翻译选中文字', '启用划词翻译…'],
    ['summarize', '总结选中文字', ''],
  ] as const
  for (const [action, activeLabel, inactiveLabel] of selectionButtons) {
    const enabled = selectionActionEnabled(action)
    const label = enabled ? activeLabel : inactiveLabel
    if (label) {
      const button = d.button(label, () => {
        if (!runtime.currentFile && selectionActionEnabled(action)) return
        d.dialog.close()
        openSelectionAction(action)
      }, selections)
      button.disabled = enabled && !runtime.currentFile
    }
  }

  // Only expose these built-ins when searching. Plugin registrations and
  // destructive commands must not become executable through free text.
  const extra = [
    commands('文件', [
      ['open-file', 'O'], ['open-folder', 'Shift+O', '打开书库'], ['new-file', 'N'],
      ['quick-switch', 'P'], ['new-tab', 'T'], ['go-home', 'Shift+H'],
      ['export-pdf', 'Shift+P', '导出PDF'], ['export-html', 'Shift+E', '导出HTML'],
    ]),
    commands('面板', [
      ['toggle-sidebar', '\\'], ['toggle-editor', '1'], ['toggle-preview', '2', '切换阅读面板'],
      ['toggle-outline', '3'], ['toggle-backlink', '4', '反链'],
    ], true),
    commands('阅读与写作模式', [['toggle-focus', 'Shift+D'], ['toggle-typewriter', 'Shift+T']], true),
    commands('字号', [['zoom-in', '='], ['zoom-out', '-'], ['zoom-reset', '0']], true),
    commands('应用设置', ['reading-settings', 'model-settings', 'diagram-settings', 'plugins']),
    commands('切换主题', themes.map(({ id }) => 'theme-' + id)),
  ]
  let available: HTMLButtonElement[] = []
  function filter() {
    const query = search.value.toLowerCase().trim()
    if (query && !extra[0].isConnected) d.body.prepend(...extra)
    if (!query) for (const group of extra) group.remove()
    const terms = query.split(/\s+/)
    available = []
    let matches = 0
    for (const group of d.body.querySelectorAll('section')) {
      const category = group.querySelector('h3')!.textContent
      let visible = false
      for (const button of group.querySelectorAll('button')) {
        const text = [category, button.textContent, button.dataset.alias].join(' ').toLowerCase()
        button.hidden = !terms.every(term => text.includes(term))
        button.classList.remove('tool-first')
        if (button.hidden) continue
        visible = true
        matches++
        if (!button.disabled) available.push(button)
      }
      group.hidden = !visible
    }
    available[0]?.classList.add('tool-first')
    d.status.textContent = !matches ? '未找到匹配的工具' : !available.length ? '请先打开文档或书库，再使用这些工具。' : ''
    d.body.scrollTop = 0
  }

  search.addEventListener('input', filter)
  d.dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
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
