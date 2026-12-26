import { element } from './toolDialog'
import type { RelationResult } from '../../shared/ipc'

let openFileFn: ((path: string, opts?: { line?: number }) => Promise<boolean> | void) | null = null
let request = 0

export function setBacklinkNav(fn: (path: string, opts?: { line?: number }) => Promise<boolean> | void) {
  openFileFn = fn
}

function reference(link: RelationResult['backlinks'][number]) {
  const item = element('button', '', 'backlink-item')
  item.title = link.path
  const name = link.path.split('/').pop() || link.path
  item.append(element('strong', name), element('span', '第 ' + link.line + ' 行', 'bl-line'))
  if (link.context) item.append(element('span', link.context.replace(/<br\s*\/?>/gi, '\n'), 'bl-context'))
  item.onclick = () => void openFileFn?.(link.path, { line: link.line })
  return item
}

export async function refreshBacklinks(currentPath: string | null, scanMentions = false): Promise<void> {
  const epoch = ++request
  const host = document.getElementById('backlink-list')
  const count = document.getElementById('backlink-count')
  if (!host || !count) return
  host.replaceChildren()
  host.classList.remove('no-relations')
  count.hidden = true
  count.textContent = ''
  if (!currentPath || host.closest('.pane-collapsed')) {
    void window.mdr.indexRelations?.(null).catch(() => {})
    return
  }
  host.append(element('p', scanMentions ? '正在查找未链接提及…' : '正在读取引用…', 'tree-empty'))
  try {
    const result: RelationResult = window.mdr.indexRelations
      ? await window.mdr.indexRelations(currentPath, scanMentions)
      : { backlinks: (await window.mdr.indexBacklinks(currentPath)).map(link => ({ ...link, context: '' })), mentions: [] }
    if (epoch !== request) return
    const { backlinks, mentions, mentionsDeferred } = result
    count.textContent = String(backlinks.length)
    count.hidden = false
    if (!mentionsDeferred && !backlinks.length && !mentions.length) {
      host.classList.add('no-relations')
      host.replaceChildren(element('p', '暂无反向链接或未链接提及', 'tree-empty'))
      return
    }
    const items = document.createDocumentFragment()
    for (const link of backlinks) items.append(reference(link))
    if (mentionsDeferred) {
      const scan = element('button', '查找未链接提及', 'backlink-scan')
      scan.onclick = () => void refreshBacklinks(currentPath, true)
      items.append(scan)
    } else if (mentions.length || scanMentions) {
      items.append(element('h3', '未链接提及 · ' + mentions.length))
      for (const link of mentions) items.append(reference(link))
    }
    host.replaceChildren(items)
  } catch (error) {
    if (epoch === request) host.replaceChildren(element('p', `读取引用失败：${String(error)}`, 'tree-empty'))
  }
}
