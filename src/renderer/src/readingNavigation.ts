// Only explicit reading commands animate. Session restore and editor sync
// still set scrollTop directly.
let mark: Animation | undefined

export function jumpInPreview(scroller: HTMLElement, target?: Element) {
  mark?.cancel()
  mark = undefined
  const viewport = scroller.clientHeight
  if (!viewport || (target && !target.getClientRects().length)) return
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  const distance = target
    ? target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      - (parseFloat(getComputedStyle(target).scrollMarginTop) || 0)
    : -scroller.scrollTop
  // A short native scroll keeps nearby context visible. Avoid flying past
  // unrelated paragraphs on a large jump, especially in a split window.
  const nearby = Math.abs(distance) <= viewport
  scroller.scrollTo({ top: scroller.scrollTop + distance, behavior: !reduce && nearby ? 'smooth' : 'instant' })

  if (reduce || !target?.matches('h1,h2,h3,h4,h5,h6')) return
  // Do not alter the document, text selection, focus or exported HTML.
  const tint = { backgroundColor: 'var(--accent-soft)' }
  mark = target.animate([tint, { ...tint, offset: 0.45 }, { backgroundColor: 'transparent' }],
    { id: 'reading-target', duration: 720 })
  mark.onfinish = mark.oncancel = event => {
    if (mark === event.target) mark = undefined
  }
}
