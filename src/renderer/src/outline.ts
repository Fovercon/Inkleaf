import { getState, saveState } from './state'

interface Section {
  heading: HTMLElement
  row: HTMLElement
}

export class DocumentOutline {
  private sections: Section[] = []
  private activeRow: HTMLElement | null = null

  constructor(private preview: HTMLElement, private nav: HTMLElement, private scroller: HTMLElement) {}

  clear() {
    this.sections = []
    this.activeRow = null
    this.nav.replaceChildren()
  }

  build(path: string | null) {
    this.clear()
    const headings = Array.from(this.preview.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'))
    if (!headings.length) {
      const empty = document.createElement('div')
      empty.className = 'tree-empty'
      empty.textContent = '（无标题）'
      this.nav.append(empty)
      return
    }

    const saved = path ? getState().foldedHeadingsByPath[path] : []
    const collapsed = new Set(Array.isArray(saved) ? saved : [])
    const levelOf = (heading: HTMLElement) => Number(heading.tagName[1])
    const minLevel = headings.reduce((min, heading) => Math.min(min, levelOf(heading)), 6)
    const fragment = document.createDocumentFragment()
    let foldedParent: { level: number; row: HTMLElement } | undefined

    headings.forEach((heading, index) => {
      const level = levelOf(heading)
      if (foldedParent && level > foldedParent.level) {
        this.sections.push({ heading, row: foldedParent.row })
        return
      }
      foldedParent = undefined
      const key = heading.id || `#${index}`
      const title = heading.textContent ?? ''
      const hasChildren = index + 1 < headings.length && levelOf(headings[index + 1]) > level
      const row = document.createElement('div')
      row.className = 'outline-item' + (hasChildren ? ' has-children' : '')
      row.dataset.id = key
      row.dataset.depth = String(level - minLevel)
      row.style.paddingLeft = `${(level - minLevel) * 12 + 6}px`

      const disc = document.createElement(hasChildren ? 'button' : 'span')
      disc.className = 'ol-disc'
      if (disc instanceof HTMLButtonElement) {
        const folded = collapsed.has(key)
        disc.type = 'button'
        disc.setAttribute('aria-expanded', String(!folded))
        disc.title = `${folded ? '展开' : '折叠'}「${title}」`
        disc.setAttribute('aria-label', disc.title)
        disc.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-chev"/></svg>'
        if (folded) foldedParent = { level, row }
        disc.addEventListener('click', e => {
          e.stopPropagation()
          if (!path) return
          if (folded) collapsed.delete(key)
          else collapsed.add(key)
          const byPath = getState().foldedHeadingsByPath
          if (collapsed.size) byPath[path] = [...collapsed]
          else delete byPath[path]
          saveState()
          const restoreFocus = document.activeElement === disc
          this.build(path)
          if (restoreFocus) this.sections[index]?.row.querySelector('button')?.focus({ preventScroll: true })
        })
      }
      const label = document.createElement('button')
      label.type = 'button'
      label.className = 'ol-text'
      label.title = title
      label.textContent = title
      row.addEventListener('click', () => heading.scrollIntoView({
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start',
      }))
      row.append(disc, label)
      fragment.append(row)
      this.sections.push({ heading, row })
    })
    this.nav.append(fragment)
    this.updateActiveHeading()
  }

  updateActiveHeading() {
    if (!this.sections.length || !this.scroller.clientHeight) return
    const threshold = this.scroller.getBoundingClientRect().top + 90
    const maxScroll = this.scroller.scrollHeight - this.scroller.clientHeight
    let index = this.sections.length - 1
    if (maxScroll <= 1 || this.scroller.scrollTop < maxScroll - 1) {
      // Heading positions can change while images load, so read live positions.
      let low = 0, high = this.sections.length
      while (low < high) {
        const mid = Math.floor((low + high) / 2)
        if (this.sections[mid].heading.getBoundingClientRect().top <= threshold) low = mid + 1
        else high = mid
      }
      index = low - 1
    }
    const row = this.sections[index]?.row ?? null
    if (row === this.activeRow) return
    this.activeRow?.classList.remove('active')
    this.activeRow?.querySelector('.ol-text')?.removeAttribute('aria-current')
    this.activeRow = row
    if (!row) return
    row.classList.add('active')
    row.querySelector('.ol-text')?.setAttribute('aria-current', 'location')
    if (this.nav.clientHeight) {
      const viewport = this.nav.getBoundingClientRect()
      const item = row.getBoundingClientRect()
      if (item.top < viewport.top) this.nav.scrollTop += item.top - viewport.top
      else if (item.bottom > viewport.bottom) this.nav.scrollTop += item.bottom - viewport.bottom
    }
  }
}
