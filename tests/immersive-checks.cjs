const assert = require('node:assert/strict')

// A toolbar click blurs the editor before the popover opens. Use native
// pointer delivery here so a programmatic button.click() cannot mask it.
module.exports = async ({ win, run, until, press, switchLayout, panes, checks, other }) => {
  win.showInactive()
  const input = win.webContents.debugger
  input.attach('1.3')
  await input.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const pointerClick = async selector => {
    const point = await run(`(() => {
      const box = document.querySelector('${selector}').getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })()`)
    for (const type of ['mousePressed', 'mouseReleased']) {
      await input.sendCommand('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point })
    }
  }
  const snapshot = () => run(`(() => {
    const { widths, collapsed, layoutMode, typewriter, focusMode } = __layout.getState()
    const { state, scrollDOM, hasFocus } = __layout.editor.view
    return { widths, collapsed, layoutMode, typewriter, focusMode, editorTop: scrollDOM.scrollTop,
      previewTop: __layout.previewScroll.scrollTop, selection: state.selection.toJSON(),
      previewSelection: __layout.preview.contains(getSelection().anchorNode) ? getSelection().toString() : '',
      focus: hasFocus ? 'editor' : document.activeElement.id }
  })()`)
  const waitForLayout = () => run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
  try {
    for (const mode of ['writing', 'reading', 'custom']) {
      await switchLayout(mode)
      if (mode === 'custom') await run(`(() => {
        const s = __layout.getState()
        Object.assign(s.widths, { sidebar: 238, editor: 428, outline: 205 })
        Object.assign(s.collapsed, { editor: false, preview: false, sidebar: false, outline: true, backlink: true })
        __layout.applyLayout()
      })()`)
      await waitForLayout()
      if (mode === 'reading') await run(`(() => {
        document.getElementById("sidebar-collapse").focus()
        const node = __layout.preview.querySelector('p').firstChild
        getSelection().setBaseAndExtent(node, 6, node, 1)
      })()`)
      else await run(`(() => {
        const v = __layout.editor.view, start = v.state.doc.line(41).from
        v.focus()
        v.dispatch({ selection: { anchor: start + 5, head: start }, scrollIntoView: true })
      })()`)
      await new Promise(r => setTimeout(r, 120))
      const before = await snapshot(), visible = await panes()
      assert.equal(before.focus, mode === 'reading' ? 'sidebar-collapse' : 'editor')
      if (mode === 'reading') assert.ok(before.previewSelection.length > 0)
      for (let round = 0; round < 2; round++) {
        await pointerClick('#btn-layout-menu')
        await until('document.querySelector("#layout-menu:popover-open")?.getAnimations().length===0')
        await pointerClick('[data-layout-mode=immersive]')
        await until('document.body.classList.contains("immersive")')
        await press('Escape', 27)
        await until('!document.body.classList.contains("immersive")')
        await waitForLayout()
        assert.deepEqual(await snapshot(), before, mode + ' must resume in place, pass ' + (round + 1))
        assert.deepEqual(await panes(), visible)
      }
    }
    checks.push('Escape from immersive restores writing, reading and custom layout, selection, focus and scroll offsets twice')
    await switchLayout('writing')
    await switchLayout('immersive')
    await run('__layout.previewScroll.scrollTop=2480')
    await press('Escape', 27)
    await waitForLayout()
    assert.equal((await snapshot()).layoutMode, 'writing')
    assert.ok((await snapshot()).previewTop > 2250, 'Scrolling in the reading view must update the return position')
    await switchLayout('immersive')
    await run('__layout.openFile(' + JSON.stringify(other) + ')')
    await press('Escape', 27)
    await until('!document.body.classList.contains("immersive")')
    assert.equal((await snapshot()).layoutMode, 'reading', 'A different document must not inherit the last return point')
    assert.equal(await run('__layout.runtime.currentFile'), other)
    await switchLayout('custom')
    checks.push('immersive keeps deliberate reading progress and falls back to standard reading after switching documents')
  } finally { input.detach() }
}
