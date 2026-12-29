import type { DocSession, TabManager } from './docSession'
import '../styles/documentTabs.css'

export function setupDocumentTabs(
  bar: HTMLElement, tabs: TabManager, currentFile: () => string | null,
  activate: (index: number) => void, close: (index: number) => void,
) {
  const nodes = new Map<DocSession, HTMLElement>()
  let dragging: HTMLElement | null = null
  let marker: HTMLElement | null = null
  let selected: HTMLElement | undefined

  function clearMarker() {
    if (marker) delete marker.dataset.drop
    marker = null
  }
  function endDrag() {
    clearMarker()
    dragging?.classList.remove('dragging')
    dragging = null
  }

  // Show the exact insertion edge without moving or shrinking any tab during drag.
  function place(event: DragEvent) {
    if (!dragging) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    const items = Array.from(bar.children) as HTMLElement[]
    const from = items.indexOf(dragging)
    let slot = items.findIndex(item => {
      const box = item.getBoundingClientRect()
      return event.clientX < box.left + box.width / 2
    })
    if (slot < 0) slot = items.length
    const to = slot > from ? slot - 1 : slot
    if (event.type === 'drop') {
      endDrag()
      tabs.move(from, to)
      return
    }
    const next = to === from ? null : items[to]
    if (next === marker) return
    clearMarker()
    marker = next
    if (marker) marker.dataset.drop = to < from ? 'before' : 'after'
  }
  bar.addEventListener('dragover', place)
  bar.addEventListener('drop', place)
  bar.addEventListener('dragleave', e => {
    if (!(e.relatedTarget instanceof Node && bar.contains(e.relatedTarget))) clearMarker()
  })

  function focusAt(index: number) {
    const doc = tabs.get(index)
    if (doc) nodes.get(doc)?.focus()
  }

  function create(doc: DocSession) {
    const tab = document.createElement('div')
    tab.className = 'doc-tab'
    tab.setAttribute('role', 'tab')
    tab.setAttribute('aria-description', '左右键选择，回车打开，Shift 加左右键调整顺序，Delete 关闭标签页')
    tab.draggable = true
    const name = document.createElement('span')
    name.className = 'tab-name'
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'tab-close'
    button.textContent = '×'
    tab.append(name, button)
    const index = () => tabs.indexOf(doc.path)
    button.addEventListener('click', e => { e.stopPropagation(); close(index()) })
    tab.addEventListener('click', () => activate(index()))
    tab.addEventListener('auxclick', e => { if (e.button === 1) close(index()) })
    tab.addEventListener('pointerdown', e => { tab.draggable = e.target !== button })
    tab.addEventListener('dragstart', e => {
      if (!e.dataTransfer || tabs.count < 2 || !tab.draggable) return e.preventDefault()
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('application/x-inkleaf-tab', 'move')
      dragging = tab
      tab.classList.add('dragging')
    })
    tab.addEventListener('dragend', endDrag)
    tab.addEventListener('keydown', e => {
      if (e.target !== tab || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return
      const at = index()
      const direction = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      if (direction) {
        if (e.shiftKey) {
          tabs.move(at, at + direction)
          tab.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })
        } else {
          const next = (at + direction + tabs.count) % tabs.count
          focusAt(next)
        }
      } else if (e.key === 'Home' || e.key === 'End') {
        focusAt(e.key === 'Home' ? 0 : tabs.count - 1)
      } else if (e.key === 'Delete') close(at)
      else if (e.key === 'Enter' || e.key === ' ') activate(at)
      else return
      e.preventDefault()
      e.stopPropagation()
    })
    nodes.set(doc, tab)
    return tab
  }

  // Preserve the actual button, its keyboard focus and any drag in progress across saves.
  return function renderTabs() {
    const focus = document.activeElement as HTMLElement | null
    const at = Array.from(bar.children).findIndex(tab => tab.contains(focus))
    const docs = tabs.all()
    for (const [doc, tab] of nodes) if (!docs.includes(doc)) {
      if (dragging === tab || marker === tab) endDrag()
      tab.remove()
      nodes.delete(doc)
    }
    const previous = selected
    selected = undefined
    for (const [i, doc] of docs.entries()) {
      const tab = nodes.get(doc) ?? create(doc)
      const active = i === tabs.activeIndex && currentFile() === doc.path
      const button = tab.lastElementChild as HTMLButtonElement
      if (tab.title !== doc.path) {
        const name = doc.path.split('/').pop() ?? doc.path
        tab.firstElementChild!.textContent = name
        tab.title = doc.path
        button.title = '关闭「' + name + '」标签页'
        button.setAttribute('aria-label', button.title)
      }
      if (active) selected = tab
      tab.classList.toggle('active', active)
      tab.classList.toggle('dirty', doc.dirty)
      tab.setAttribute('aria-label', tab.firstElementChild!.textContent + (doc.dirty ? '，未保存' : ''))
      tab.setAttribute('aria-selected', String(active))
      tab.tabIndex = button.tabIndex = i === tabs.activeIndex ? 0 : -1
      if (bar.children[i] !== tab) bar.insertBefore(tab, bar.children[i] ?? null)
    }
    if (at >= 0 && focus && document.activeElement !== focus) {
      const fallback = bar.children[Math.min(at, docs.length - 1)] as HTMLElement | undefined
      const next = focus.isConnected ? focus : fallback ?? document.getElementById('btn-home')
      next?.focus()
    }
    if (selected !== previous) selected?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })
  }
}
