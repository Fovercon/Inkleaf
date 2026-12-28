/**
 * Command palette in the style of the Obsidian quick switcher:
 * - files mode (⌘P): fuzzy filename matching, empty query shows recent files
 * - search mode (⇧⌘F): full-text search over the library, results grouped per file
 * Keyboard: ↑/↓ navigate, Enter open, Esc close.
 */

import { baseName, documentDirectory, documentRoot, escapeHtml } from './util'
import { recentLibraryRoots } from './workspaces'
import { searchSnippet } from './searchResult'
import type { SearchMatch } from '../../shared/knowledge'

export type PaletteMode = 'files' | 'search'

export interface PaletteOpts {
  listFiles: () => Promise<string[]>
  searchText: (q: string, isRegex?: boolean) => Promise<SearchMatch[]>
  recent: () => string[]
  libraryRoot: () => string | null
  onOpenFile: (path: string) => void
  onOpenHit: (match: SearchMatch) => void
}

interface FuzzyResult {
  score: number
  indices: number[]
}

function fuzzyMatch(text: string, query: string): FuzzyResult | null {
  if (!query) return { score: 0, indices: [] }
  const t = text.toLowerCase()
  const q = query.toLowerCase()
  let ti = 0
  let score = 0
  let streak = 0
  const indices: number[] = []
  for (let i = 0; i < q.length; i++) {
    const idx = t.indexOf(q[i], ti)
    if (idx === -1) return null
    if (idx === ti && i > 0) {
      score += 6
      streak += 4
    } else {
      streak = 0
    }
    score += streak
    if (idx === 0 || /[\s\-_/.]/.test(t[idx - 1] ?? ' ')) score += 8
    score += Math.max(0, 6 - (idx - ti))
    indices.push(idx)
    ti = idx + 1
  }
  return { score, indices }
}

function highlightName(name: string, indices: number[], offset = 0): string {
  const set = new Set(indices.filter((i) => i >= offset).map((i) => i - offset))
  let html = ''
  let index = 0
  for (const char of name) {
    html += set.has(index) ? `<span class="hl">${escapeHtml(char)}</span>` : escapeHtml(char)
    index += char.length
  }
  return html
}

export function openPalette(mode: PaletteMode, opts: PaletteOpts) {
  const previous = document.querySelector<HTMLDialogElement>('.palette-overlay')
  previous?.close()
  previous?.remove()

  const root = opts.libraryRoot()
  const filesMode = mode === 'files'
  const overlay = document.createElement('dialog')
  overlay.className = 'palette-overlay'
  overlay.setAttribute('aria-labelledby', 'palette-title')
  overlay.innerHTML = `
    <div class="palette">
      <div class="palette-heading">
        <label id="palette-title" for="palette-query">${filesMode ? '快速切换' : '搜索全文'}</label>
        <span class="palette-status" role="status"></span>
        <button type="button" class="palette-close" aria-label="关闭${filesMode ? '快速切换' : '全文搜索'}">×</button>
      </div>
      <div class="palette-field">
        <svg class="icon" aria-hidden="true"><use href="#i-search"/></svg>
        <input class="palette-input" id="palette-query" type="text" autocomplete="off" spellcheck="false" autofocus
          role="combobox" aria-controls="palette-results" aria-expanded="true" aria-autocomplete="list">
      </div>
      <div class="palette-list" id="palette-results" role="listbox" aria-label="搜索结果"></div>
      <div class="palette-keys">
        <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span>
        <span><kbd>Esc</kbd> 关闭</span>
      </div>
    </div>`
  const input = overlay.querySelector('input')!
  input.placeholder = filesMode ? '输入文件名或相对路径' : '输入关键词，或以 / 开头使用正则表达式'
  const list = overlay.querySelector<HTMLElement>('.palette-list')!
  const status = overlay.querySelector<HTMLElement>('.palette-status')!
  document.body.append(overlay)
  overlay.showModal()

  let active = 0
  let revision = 0
  let debounceTimer: number | undefined
  const options: HTMLElement[] = []
  const close = () => {
    clearTimeout(debounceTimer)
    overlay.close()
    overlay.remove()
  }
  overlay.addEventListener('cancel', close)
  overlay.querySelector('.palette-close')!.addEventListener('click', close)
  overlay.addEventListener('mousedown', e => {
    if (e.target === overlay) close()
  })

  // A delayed IPC response must never replace a newer query or switch libraries.
  const current = (request: number) => {
    if (!overlay.open || request !== revision) return false
    if (opts.libraryRoot() === root) return true
    close()
    return false
  }

  const select = (index: number) => {
    options[active]?.classList.remove('active')
    options[active]?.setAttribute('aria-selected', 'false')
    active = index
    const row = options[index]
    if (!row) return
    row.classList.add('active')
    row.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', row.id)
    row.scrollIntoView({ block: 'nearest' })
  }

  const addOption = (row: HTMLElement, open: () => void) => {
    row.id = 'pal-option-' + options.length
    row.setAttribute('role', 'option')
    row.setAttribute('aria-selected', 'false')
    const request = revision
    row.addEventListener('mousedown', e => e.preventDefault())
    row.addEventListener('click', () => {
      if (!current(request)) return
      close()
      open()
    })
    options.push(row)
    list.append(row)
  }

  const empty = (message: string, hint: string) => {
    status.textContent = message
    list.innerHTML = '<div class="palette-empty"></div><div class="palette-hint"></div>'
    list.firstElementChild!.textContent = message
    list.lastElementChild!.textContent = hint
  }

  const fileRow = (path: string, dir: string, indices: number[] = [], byPath = false) => {
    const row = document.createElement('div')
    row.className = 'pal-row'
    const name = baseName(path)
    const nameHtml = highlightName(name, indices, byPath && dir ? dir.length + 1 : 0)
    const dirHtml = highlightName(dir, byPath ? indices : [])
    row.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-file"/></svg>' +
      `<span class="pal-name">${nameHtml}</span><span class="pal-path">${dirHtml || '书库根目录'}</span>`
    row.title = dir ? dir + '/' + name : name
    addOption(row, () => opts.onOpenFile(path))
  }

  const searchFiles = async (q: string, request: number) => {
    const files = await opts.listFiles()
    if (!current(request)) return
    const scored: { path: string; dir: string; result: FuzzyResult; byPath: boolean }[] = []
    for (const path of files) {
      const name = baseName(path)
      const dir = documentDirectory(path, root)
      const byName = fuzzyMatch(name, q)
      const result = byName ?? (dir ? fuzzyMatch(dir + '/' + name, q) : null)
      if (result) scored.push({ path, dir, result, byPath: !byName })
    }
    if (!scored.length) return empty('没有匹配的文件', '试试更短的文件名，或输入书库中的文件夹名。')
    scored.sort((a, b) => b.result.score - a.result.score || a.path.length - b.path.length)
    status.textContent = scored.length > 30 ? '显示前 30 项，共 ' + scored.length + ' 项' : scored.length + ' 个文件'
    for (const { path, dir, result, byPath } of scored.slice(0, 30)) fileRow(path, dir, result.indices, byPath)
    select(0)
  }

  const searchText = async (raw: string, request: number) => {
    const isRegex = raw.startsWith('/')
    let q = isRegex ? raw.slice(1) : raw
    if (isRegex && q.length > 1 && q.endsWith('/')) q = q.slice(0, -1)
    if (!q) return empty('输入正则表达式', '在 / 后输入匹配规则，例如 /第[一二三]章/。')
    const results = await opts.searchText(q, isRegex)
    if (!current(request)) return
    if (!results.length) return empty('没有找到匹配内容', isRegex ? '请检查正则表达式，或去掉开头的 / 搜索普通文本。' : '试试其他关键词，或在高级搜索中限定路径。')
    const grouped = new Map<string, SearchMatch[]>()
    for (const hit of results) {
      const hits = grouped.get(hit.path)
      if (hits) hits.push(hit)
      else grouped.set(hit.path, [hit])
    }
    status.textContent = `${isRegex ? '正则 · ' : ''}显示 ${grouped.size} 篇文档中的 ${results.length} 处`
    for (const [path, hits] of grouped) {
      const title = document.createElement('div')
      title.className = 'pal-section'
      const name = baseName(path)
      const dir = documentDirectory(path, root) || '书库根目录'
      title.innerHTML = `<span class="pal-file">${escapeHtml(name)}</span><span class="pal-path">${escapeHtml(dir)}</span><span class="pal-count">${hits.length} 处</span>`
      title.title = name + ' · ' + dir
      list.append(title)
      for (const hit of hits) {
        const row = document.createElement('div')
        row.className = 'pal-line'
        const location = document.createElement('span')
        location.className = 'pal-lineno'
        location.textContent = String(hit.line) + (hit.range ? ':' + hit.range.column : '')
        const snippet = document.createElement('span')
        snippet.className = 'pal-text'
        snippet.append(searchSnippet(hit))
        row.append(location, snippet)
        row.setAttribute('aria-label', `${name}，${dir}，第 ${hit.line} 行，${snippet.textContent}`)
        addOption(row, () => opts.onOpenHit(hit))
      }
    }
    select(0)
  }

  const run = () => {
    const q = input.value.trim()
    const request = ++revision
    clearTimeout(debounceTimer)
    options.length = 0
    active = 0
    input.removeAttribute('aria-activedescendant')
    list.replaceChildren()
    list.scrollTop = 0
    if (!q) {
      if (!filesMode) return empty('搜索当前书库', '输入关键词查找正文，输入 / 开始正则搜索。')
      const recent = opts.recent().slice(0, 8)
      if (!recent.length) return empty('还没有最近文档', '输入文件名或相对路径，查找当前书库中的文档。')
      const roots = recentLibraryRoots()
      status.textContent = '最近打开'
      for (const path of recent) {
        const owner = documentRoot(path, root, roots)
        fileRow(path, documentDirectory(path, owner, owner !== root))
      }
      select(0)
      return
    }
    status.textContent = '正在搜索…'
    debounceTimer = window.setTimeout(() => {
      const search = filesMode ? searchFiles : searchText
      void search(q, request).catch(() => {
        if (current(request)) empty('搜索失败', '请检查书库是否可用，再重新搜索。')
      })
    }, 130)
  }

  input.addEventListener('input', run)
  input.addEventListener('keydown', e => {
    e.stopPropagation()
    if (e.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (options.length) select((active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      options[active]?.click()
    }
  })
  run()
}
