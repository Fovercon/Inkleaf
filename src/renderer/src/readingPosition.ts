// Descend through normal-flow containers. A list, quote or table may itself
// occupy hundreds of screens, and a slider may generate many events per frame.
function firstBlock(container: Element, top: number): Element | null {
  const children = container.children
  let lo = 0, hi = children.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const rect = children[mid].getBoundingClientRect()
    if (!rect.height && !children[mid].getClientRects().length) {
      // Hidden HTML has an all-zero rectangle even after visible content.
      // It cannot tell us which half contains the reading position.
      while (lo < hi && children[lo].getBoundingClientRect().bottom <= top) lo++
      break
    }
    if (rect.bottom <= top) lo = mid + 1
    else hi = mid
  }
  const child = children.item(lo)
  if (!child) return null
  // A tight list item can have bare text before a nested list.
  if (container.tagName === 'LI' && (!child.matches('p, ul, ol, blockquote') || child.getBoundingClientRect().top > top)) return null
  if (child.matches('ul, ol, li, blockquote, table, thead, tbody, article.model-message, .model-answer')) return firstBlock(child, top) ?? child
  return child
}

function visibleText(block: Element, top: number): Range | null {
  if (!block.matches('p, li, dd, h1, h2, h3, h4, h5, h6')) return null
  if (block.getBoundingClientRect().top + parseFloat(getComputedStyle(block).lineHeight) > top) return null

  // Ranges also work beneath the settings popover and do not touch Selection.
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let lo = 0, hi = (node as Text).length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      range.setStart(node, mid)
      range.setEnd(node, mid + 1)
      if (range.getBoundingClientRect().bottom <= top) lo = mid + 1
      else hi = mid
    }
    if (lo === (node as Text).length) continue
    range.setStart(node, lo)
    range.setEnd(node, lo + 1)
    return range
  }
  return null
}

const anchors = new WeakMap<Element, { target: Element | Range; offset: number }>()

export function preserveReadingPosition(scroller: HTMLElement, preview: HTMLElement, change: () => void) {
  if (!scroller.clientHeight || !scroller.scrollTop) return change()
  const top = scroller.getBoundingClientRect().top
  const block = firstBlock(preview, top)
  if (!block) return change()
  // Reuse the exact offset and character while dragging. Scroll positions are
  // rounded to device pixels, and each newly wrapped line can start earlier.
  let anchor = anchors.get(block)
  if (!anchor || (anchor.target instanceof Range && !block.contains(anchor.target.startContainer)) ||
      Math.abs(anchor.target.getBoundingClientRect().top - top - anchor.offset) >= 1) {
    const target = visibleText(block, top) ?? block
    anchor = { target, offset: target.getBoundingClientRect().top - top }
    anchors.set(block, anchor)
  }
  change()
  if (scroller.clientHeight && preview.contains(block)) {
    scroller.scrollTop += anchor.target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - anchor.offset
  }
}
