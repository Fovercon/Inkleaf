import type { LayoutMode, PaneLayout as Layout } from './state'
import { activateLayout, snapshotLayout } from './layoutModes'
import { element, input, toolDialog, toolPicker } from './toolDialog'
import { baseName } from './util'
export interface LibraryWorkspace { tabs: string[]; activeIndex: number; expanded: string[]; home?: boolean }
interface LibraryVisit { openedAt: number; documents: number }
interface WorkspaceStore { version: 1; recent: string[]; visits?: Record<string, LibraryVisit>; libraries: Record<string, LibraryWorkspace>; layouts: Record<string, Layout> }
const KEY = 'inkleaf.workspaces.v1'
export function normalizeLibraryRoot(root: string): string {
  return root.replace(/\/{2,}/g, '/').replace(/\/\.(?=\/|$)/g, '').replace(/\/$/, '') || '/'
}
function read(): WorkspaceStore {
  const raw = localStorage.getItem(KEY)
  if (!raw) return { version: 1, recent: [], libraries: {}, layouts: {} }
  const value = JSON.parse(raw) as WorkspaceStore
  if (value.version !== 1 || !Array.isArray(value.recent) || !value.libraries || !value.layouts) throw new Error('工作区设置无法读取，请保留数据后检查本机配置')
  // Older versions stored only paths, most recent first.
  value.recent = [...new Set(value.recent.filter(p => typeof p === 'string' && p.startsWith('/')).map(normalizeLibraryRoot))].slice(0, 30)
  return value
}
function write(store: WorkspaceStore) { localStorage.setItem(KEY, JSON.stringify(store)) }
export function recentLibraryRoots(): string[] {
  // An unreadable workspace must not prevent the welcome page from rendering.
  try { return read().recent } catch { return [] }
}
export function rememberLibrary(root: string, documents: number) {
  const store = read()
  store.recent = [root, ...store.recent.filter(p => p !== root)].slice(0, 30)
  store.visits ??= {}
  store.visits[root] = { openedAt: Date.now(), documents }
  for (const key of Object.keys(store.visits)) if (!store.recent.includes(key)) delete store.visits[key]
  write(store)
}
export function saveLibraryWorkspace(root: string, workspace: LibraryWorkspace) {
  const store = read()
  store.libraries[root] = structuredClone(workspace)
  write(store)
}
export function libraryWorkspace(root: string): LibraryWorkspace | undefined {
  const value = read().libraries[root]
  if (!value || !Array.isArray(value.tabs) || !Array.isArray(value.expanded)) return undefined
  const inside = (p: string) => typeof p === 'string' && p.startsWith(root === '/' ? '/' : root + '/')
  return { tabs: value.tabs.filter(inside), activeIndex: value.activeIndex, expanded: value.expanded.filter(inside), home: value.home === true }
}
export function openLibraries(open: (root: string) => Promise<boolean>, choose: () => Promise<void>, onRemove?: () => void) {
  const d = toolPicker('最近书库')
  d.dialog.classList.add('recent-libraries')
  const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
  const refresh = () => {
    d.body.replaceChildren()
    const { recent: roots, visits } = read()
    if (!roots.length) d.body.append(element('p', '打开一个文件夹后，它会出现在这里。', 'tool-hint'))
    for (const root of roots) {
      const row = element('div', '', 'recent-library-row')
      const name = baseName(root) || root
      const entry = d.button('', async () => { if (await open(root)) d.dialog.close(); else throw new Error('无法打开书库，请检查目录是否存在且可以访问。当前书库已保留。') }, row)
      entry.className = 'recent-library-open'
      entry.title = root
      entry.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-folder"/></svg>'
      const info = element('span', '', 'recent-library-info')
      const heading = element('span', '', 'recent-library-heading')
      heading.append(element('strong', name))
      const visit = visits?.[root]
      if (visit && Number.isSafeInteger(visit.documents) && visit.documents >= 0) heading.append(element('small', `${visit.documents} 篇`))
      info.append(heading, element('span', root, 'recent-library-path'))
      if (visit && typeof visit.openedAt === 'number') {
        const opened = new Date(visit.openedAt)
        if (Number.isFinite(opened.getTime())) info.append(element('small', '上次打开 ' + dateFormat.format(opened)))
      }
      entry.append(info)
      const remove = d.button('×', () => {
        const store = read()
        store.recent = store.recent.filter(p => p !== root)
        if (store.visits) delete store.visits[root]
        write(store)
        onRemove?.()
        refresh()
        const next = d.body.querySelectorAll<HTMLButtonElement>('.recent-library-open')
        const focusTarget = next[Math.min(roots.indexOf(root), next.length - 1)] ?? chooseButton
        requestAnimationFrame(() => focusTarget.focus())
      }, row)
      remove.className = 'recent-library-remove'
      remove.title = '从最近书库移除「' + name + '」'
      remove.setAttribute('aria-label', remove.title)
      d.body.append(row)
    }
  }
  const chooseButton = d.button('打开其他书库…', async () => { d.dialog.close(); await choose() })
  chooseButton.className = 'recent-library-choose'
  void d.run(refresh)
}
export function openLayouts(apply: () => void) {
  const d = toolDialog('阅读与写作布局'), name = input('布局名称')
  d.body.append(name.wrap)
  const list = element('div'); d.body.append(list)
  const use = (mode: LayoutMode, layout?: Layout) => {
    activateLayout(mode, layout)
    apply()
    d.status.textContent = '布局已应用'
  }
  d.button('沉浸预设', () => use('immersive'))
  d.button('阅读预设', () => use('reading'))
  d.button('写作预设', () => use('writing'))
  const validName = () => { const n = name.field.value.trim(); if (!n || n.length>80 || ['__proto__','constructor','prototype'].includes(n)) throw new Error('请输入 1–80 字的布局名称'); return n }
  const refresh = () => {
    list.replaceChildren()
    for (const [key, layout] of Object.entries(read().layouts)) {
      const row = element('div', '', 'tool-row'); row.append(element('span', key))
      d.button('应用', () => use('custom', layout), row)
      d.button('重命名', () => { const n = validName(), store = read(); if (n !== key && Object.hasOwn(store.layouts,n)) throw new Error('该布局名已存在'); delete store.layouts[key]; store.layouts[n] = layout; write(store); refresh() }, row)
      d.button('删除', () => { const store = read(); delete store.layouts[key]; write(store); refresh() }, row)
      list.append(row)
    }
  }
  d.button('保存当前布局', () => { const n = validName(), store=read(); if (Object.hasOwn(store.layouts,n)) throw new Error('名称已存在，请输入新名称'); store.layouts[n]=snapshotLayout(); write(store); refresh(); d.status.textContent='已保存布局' })
  void d.run(refresh)
}
