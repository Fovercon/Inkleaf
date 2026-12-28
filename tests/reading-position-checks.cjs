const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

// Run in Chromium so line breaks, font metrics and the scroll range are real.
function exercise() {
  const scroller = document.getElementById('preview-scroll')
  const offset = target => target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
  const adjust = (name, value) => {
    const input = document.getElementById('reading-' + name)
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  adjust('spacing', 1.9)
  const atStart = scroller.scrollTop
  const item = document.querySelectorAll('#preview li li')[99]
  scroller.scrollTop += offset(item)
  for (let n = 20; n <= 24; n++) adjust('spacing', n / 10)
  const rowOffset = offset(item)

  // Track a character at the start of a wrapped line in a single paragraph.
  // Shrinking and expanding repeatedly must not accumulate a line of drift.
  const node = document.querySelector('#preview > p').firstChild
  const glyph = document.createRange()
  const locate = i => { glyph.setStart(node, i); glyph.setEnd(node, i + 1); return offset(glyph) }
  let pos = Math.floor(node.length / 2)
  const line = locate(pos)
  while (pos && locate(pos - 1) === line) pos--
  scroller.scrollTop += locate(pos) - 2
  const start = offset(glyph)
  const drift = []
  for (const width of [740, 700, 680, 720, 780, 800]) {
    adjust('width', width)
    drift.push(offset(glyph) - start)
  }
  adjust('padding', 54)
  drift.push(offset(glyph) - start)
  document.querySelector('#reading-settings input[value=serif]').click()
  drift.push(offset(glyph) - start)
  document.querySelector('#reading-settings .reading-reset').click()
  drift.push(offset(glyph) - start)
  return { atStart, rowOffset, drift }
}

module.exports = async ({ lib, openOutlineFile, run, click, switchLayout, checks }) => {
  const file = path.join(lib, 'Long-list.md')
  const items = Array.from({ length: 220 }, (_, i) => '  - 条目 ' + (i + 1)).join('\n')
  // The middle child has no box. It must not cause a binary search to skip the list.
  await fs.writeFile(file, '- 目录\n' + items + '\n\n<div hidden>备注</div>\n\n' + '读到此处，抬眼看山。'.repeat(350))
  await switchLayout('reading')
  await openOutlineFile(file)
  await click('#btn-reading-settings')
  const { atStart, rowOffset, drift } = await run('(' + exercise.toString() + ')()')
  assert.equal(atStart, 0)
  assert.ok(Math.abs(rowOffset) <= 1, 'nested row 100 moved by ' + rowOffset)
  assert.ok(drift.every(delta => Math.abs(delta) <= 1), 'wrapped text moved by ' + drift)
  await click('#reading-settings .settings-close')
  await switchLayout('custom')
  checks.push('line height, width, padding and font changes preserve a nested item and a character across hidden HTML')
}
