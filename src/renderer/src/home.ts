import { baseName, documentDirectory, documentRoot } from './util'
import { recentLibraryRoots } from './workspaces'

const hiddenKey = 'inkleaf.home.hideRecent'
const byId = (id: string) => document.getElementById(id)!

function entry(kind: 'recent' | 'library', name: string, location: string) {
  const item = document.createElement('button')
  item.className = 'home-' + kind + '-item'
  item.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-' + (kind === 'recent' ? 'file' : 'folder') + '"/></svg>' +
    '<span class="hri-name"></span><span class="hri-dir"></span>'
  item.querySelector('.hri-name')!.textContent = name
  item.querySelector('.hri-dir')!.textContent = location
  item.title = location ? name + ' · ' + location : name
  return item
}

export function renderHomeActivity(
  current: string | null, recent: string[],
  openDocument: (path: string, newTab: boolean) => void,
  openLibrary: (root: string) => void,
) {
  const activity = byId('home-activity')
  const card = document.querySelector(current ? '.library-empty-card' : '.empty-card')!
  if (activity.parentElement !== card) card.append(activity)
  const roots = recentLibraryRoots()
  const libraries = roots.filter(root => root !== current).slice(0, 5)
  byId('empty-switch-library').hidden = !roots.length
  activity.hidden = !recent.length && !libraries.length
  const docs = byId('home-recent')
  const folders = byId('home-libraries')
  const toggle = byId('home-toggle-recent')
  const render = (hidden: boolean) => {
    docs.replaceChildren()
    folders.replaceChildren()
    toggle.textContent = hidden ? '显示最近记录' : '隐藏最近记录'
    toggle.setAttribute('aria-expanded', String(!hidden))
    byId('home-lists').hidden = hidden
    byId('home-recent-block').hidden = !recent.length
    byId('home-library-block').hidden = !libraries.length
    if (hidden) return
    for (const path of recent.slice(0, 6)) {
      const root = documentRoot(path, current, roots)
      const location = documentDirectory(path, root, root !== current)
      const item = entry('recent', baseName(path), location || '书库根目录')
      item.addEventListener('click', e => openDocument(path, e.metaKey || e.ctrlKey))
      docs.append(item)
    }
    for (const root of libraries) {
      const name = baseName(root) || root
      const duplicate = roots.some(p => p !== root && baseName(p) === name)
      const item = entry('library', name, duplicate ? baseName(root.slice(0, root.lastIndexOf('/'))) : '')
      item.addEventListener('click', () => openLibrary(root))
      folders.append(item)
    }
  }
  toggle.onclick = () => {
    const hide = !byId('home-lists').hidden
    localStorage.setItem(hiddenKey, String(hide))
    render(hide)
  }
  render(localStorage.getItem(hiddenKey) === 'true')
}
