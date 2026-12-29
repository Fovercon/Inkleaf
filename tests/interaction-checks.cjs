const assert = require('node:assert/strict')

// Use live layout, including a folded section. Check the amount of geometry
// work, not elapsed milliseconds, so slower CI runners can run the same test.
function scrollProbe() {
  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;left:-500px;top:0;width:320px;height:300px;overflow:auto'
  const rows = Array.from({length: 2048}, (_, i) => {
    const row = document.createElement('div')
    row.style.height = (18 + i % 7) + 'px'
    row.dataset.sourceLine = String(i * 2 + 1)
    row.hidden = i >= 1024 && i < 1030
    return row
  })
  box.append(...rows)
  document.body.append(box)
  try {
    let line
    const sync = __layout.setupSync({onScroll() {}, scrollToLine(n) { line = n }}, box, () => true)
    let reads = 0
    for (const row of rows) {
      const rect = row.getBoundingClientRect.bind(row)
      row.getBoundingClientRect = () => { reads++; return rect() }
    }
    return [1700, 1023, 1030, 17].map(index => {
      rows[0].style.height = (index % 77 + 40) + 'px'
      box.scrollTop = rows[index].offsetTop - 24
      reads = 0
      sync(() => {}, true)
      return [Number(rows[index].dataset.sourceLine), line, reads]
    })
  } finally { box.remove() }
}

module.exports = async ({run, until, contents, checks}) => {
  const samples = await run('(' + scrollProbe.toString() + ')()')
  for (const [expected, actual, count] of samples) {
    assert.equal(actual, expected)
    assert.ok(count < 25, 'Geometry reads on a long page: ' + count)
  }
  checks.push('split scroll sync tracks reflow and folded rows without measuring the full page')

  const id = 'document.getElementById("resizer-editor")'
  const pane = 'document.getElementById("editor-pane").offsetWidth'
  const initial = await run(pane)
  const saved = await run('__layout.getState().widths.editor')
  const key = async (key, code) => {
    for (const type of ['keyDown','keyUp']) await contents.debugger.sendCommand('Input.dispatchKeyEvent', {type, key, windowsVirtualKeyCode:code})
  }
  const mouse = (type, x, y) => contents.debugger.sendCommand('Input.dispatchMouseEvent', {
    type, x, y, button:'left', buttons:type==='mouseReleased' ? 0 : 1, clickCount:1,
  })
  const [x,y] = await run('(()=>{const r='+id+'.getBoundingClientRect();return [Math.round(r.x+r.width/2),Math.round(r.y+20)]})()')
  await mouse('mousePressed', x,y)
  await mouse('mouseMoved', x-45,y)
  await until(pane+'==='+ (initial-45))
  await key('Escape',27)
  await mouse('mouseReleased',x-45,y)
  assert.equal(await run(pane), initial)
  assert.equal(await run('__layout.getState().widths.editor'), saved)
  assert.ok(await run('!'+id+'.classList.contains("active")'))
  await run(id+'.focus()')
  await key('ArrowLeft',37)
  await until(id+'.getAttribute("aria-valuenow")==="'+(initial-8)+'"')
  await key('ArrowRight',39)
  assert.equal(await run(pane), initial)
  checks.push('Escape cancels an active resize without saving; arrow keys move the separator by eight pixels')

  // Drag past the right edge of the document. Releasing should not make
  // the divider jump back or reveal text that vanished during the drag.
  const edge = await run('Math.round(document.getElementById("preview-pane").getBoundingClientRect().right)-5')
  await mouse('mousePressed', x,y)
  await mouse('mouseMoved', edge,y)
  await until(pane+'>'+initial)
  const during = await run(pane)
  await mouse('mouseReleased', edge,y)
  assert.equal(during, await run(pane), 'Divider moved on release')
  assert.ok(await run('document.getElementById("preview-pane").offsetWidth>=340'))
  checks.push('overshooting the split divider reserves the same reading space during drag and on release')
}
