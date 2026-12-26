import '../styles/toolMenu.css'
import { getCommand, runCommand } from './commands'
import { openSelectionAction, selectionActionEnabled } from './modelReader'
import { element, toolDialog } from './toolDialog'

export function openDocumentTools() {
  const d = toolDialog('创作与知识工具')
  d.dialog.classList.add('tool-menu-dialog')
  d.body.classList.add('tool-menu')

  const field = element('label', '', 'tool-search')
  field.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-search"/></svg>'
  const search = element('input')
  search.type = 'search'
  search.autocomplete = 'off'
  search.spellcheck = false
  search.placeholder = '按工具名称或类别搜索'
  search.setAttribute('aria-label', '搜索工具')
  field.append(search)
  d.body.before(field)
  const keys = element('span', '', 'tool-hint')
  keys.innerHTML = '<kbd>↑</kbd> <kbd>↓</kbd> 选择　<kbd>Enter</kbd> 执行'
  d.footer.prepend(keys)

  function section(title: string) {
    const group = element('section')
    group.append(element('h3', title))
    d.body.append(group)
    return group
  }
  function commands(title: string, ids: string[]) {
    const group = section(title)
    for (const id of ids) {
      const command = getCommand(id)
      if (!command) continue
      const label = command.title.replace(/…$/, '')
      const button = d.button(label, () => { d.dialog.close(); runCommand(id) }, group)
      button.disabled = command.when ? !command.when() : false
    }
  }
  commands('文档与写作', ['document-history', 'document-properties', 'templates', 'daily-note', 'insert-toc', 'edit-table', 'edit-image', 'edit-link'])
  commands('书库与工作区', ['advanced-search', 'rename-tag', 'recent-libraries', 'workspace-layouts', 'daily-settings'])
  const selections = section('选文工具')
  const selectionButtons = [
    ['explain', '解释选中文字', '启用 AI 问询…'],
    ['translate', '翻译选中文字', '启用划词翻译…'],
    ['summarize', '总结选中文字', ''],
  ] as const
  for (const [action, activeLabel, inactiveLabel] of selectionButtons) {
    const label = selectionActionEnabled(action) ? activeLabel : inactiveLabel
    if (label) d.button(label, () => { d.dialog.close(); openSelectionAction(action) }, selections)
  }

  let available: HTMLButtonElement[] = []
  function filter() {
    const terms = search.value.toLowerCase().trim().split(/\s+/)
    available = []
    let matches = 0
    for (const group of d.body.querySelectorAll('section')) {
      const category = group.querySelector('h3')!.textContent
      let visible = false
      for (const button of group.querySelectorAll('button')) {
        const text = (category + ' ' + button.textContent).toLowerCase()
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
