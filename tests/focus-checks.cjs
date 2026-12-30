const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

module.exports = async ({ lib, openOutlineFile, run, until, switchLayout, checks, win }) => {
  const file = path.join(lib, 'Focus.md')
  const source = [
    '# 写在雨停以前', '', '第一段', '接续的第二行', '', '> 引用', '', '## 渡口', '',
    '第一班船开出去的时候', '', '- [ ] 补一张渡口的照片', '- [ ] 整理船票', '',
    '~~~js', 'const boat = 1', '~~~', '', '长文段落。\n\n'.repeat(75),
  ].join('\n')
  await fs.writeFile(file, source)
  await switchLayout('writing')
  await openOutlineFile(file)
  const input = win.webContents.debugger
  const attached = input.isAttached()
  if (!attached) input.attach('1.3')
  await input.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const press = async (key, code, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
      await input.sendCommand('Input.dispatchKeyEvent', { key, type, windowsVirtualKeyCode: code, modifiers })
    }
  }
  const editor = '__layout.editor.view'
  const current = `(() => {const v=${editor};return v.state.doc.lineAt(v.state.selection.main.head).number})()`
  const clickLine = async line => {
    const point = await run(`(() => {
      const v=${editor}, rect=v.coordsAtPos(v.state.doc.line(${line}).from + 1)
      return {x:rect.left, y:(rect.top + rect.bottom)/2}
    })()`)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await input.sendCommand('Input.dispatchMouseEvent', { type, ...point, button:'left', clickCount:1 })
    }
    await until(`${editor}.hasFocus && ${current} === ${line}`)
  }
  const settled = () => run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  const active = 'document.querySelector("#preview > .focus-active")'
  const expectBlock = async text => {
    await settled()
    assert.ok(await run(active + '?.textContent.includes(' + JSON.stringify(text) + ')'),
      'Expected ' + text + ' at cursor line ' + await run(current) + ', got ' + await run(active + '?.textContent'))
  }
  const neutral = ' !__layout.preview.matches(".has-focus-block") && !__layout.preview.querySelector(".focus-active")'
  if (!await run('__layout.getState().focusMode')) await run('__layout.toggleFocusMode()')
  await clickLine(1)
  await expectBlock('写在雨停以前')
  await press('ArrowDown', 40)
  await until(current + '===2 &&' + neutral)
  await press('ArrowDown', 40)
  await expectBlock('第一段')
  await press('ArrowDown', 40)
  await expectBlock('第一段')
  await clickLine(6)
  await expectBlock('引用')
  await clickLine(12)
  await expectBlock('渡口的照片')
  await until('getComputedStyle(__layout.preview.querySelector("li + li")).opacity < 0.5')
  await press('ArrowDown', 40)
  await until('getComputedStyle(__layout.preview.querySelector("li + li")).opacity === "1"')
  await clickLine(16)
  await expectBlock('const boat')
  checks.push('editing focus follows cursor and keyboard through headings, paragraphs, quotes, tasks and fenced code')

  await clickLine(3)
  await expectBlock('第一段')
  await run(`(() => {
    const v=${editor}, from=v.state.doc.line(3).from
    v.dispatch({changes:{from,insert:'新段落\\n\\n'},selection:{anchor:from+1}})
  })()`)
  await settled()
  assert.ok(await run(neutral), 'The old paragraph remained highlighted before preview rendering')
  await until(active + '?.textContent==="新段落"')
  await press('z', 90, process.platform === 'darwin' ? 4 : 2)
  await until(`!__layout.editor.getContent().includes("新段落")`)
  await until(active + '?.textContent.includes("第一段")')
  await run('__layout.previewScroll.scrollTop=1000')
  await until(neutral)
  assert.equal(await run('__layout.previewScroll.scrollTop'), 1000, 'Offscreen emphasis must not pull the preview back')
  await run('__layout.previewScroll.focus({preventScroll:true})')
  await until('!' + editor + '.hasFocus && ' + active + '?.textContent.includes("长文段落")')
  await run('__layout.toggleFocusMode()')
  await until(neutral + ' && [...document.querySelectorAll("#preview > *, .cm-line")].every(el=>getComputedStyle(el).opacity==="1")')
  checks.push('blank lines and pending edits clear stale marks; undo, blur and disabling focus restore the appropriate emphasis')

  await switchLayout('reading')
  if (!await run('__layout.getState().focusMode')) await run('__layout.toggleFocusMode()')
  await until('!!' + active)
  await run('window.__beforeScroll=' + active + ';__layout.previewScroll.scrollTop=0')
  await until('!!' + active + ' && window.__beforeScroll!==' + active)
  await run('delete window.__beforeScroll;__layout.toggleFocusMode()')
  await until(neutral)
  if (!attached) input.detach()
  await switchLayout('custom')
  checks.push('reading alone follows viewport scrolling after writing focus was active')
}
