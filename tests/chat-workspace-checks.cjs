const assert = require('node:assert/strict')

module.exports = async function checkChatWorkspace({
  window, run, until, edit, select, closeChat, endChat, enterQuestion, finishChat, check, received, file, other, citeDocument, setMode
}) {
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const resize = async width => {
    window.setContentSize(width, 708)
    await until('innerWidth === ' + width)
    await pause(70)
  }
  const layout = () => run(`(() => {
    const {collapsed, widths, layoutMode} = __features.getState()
    return {collapsed, widths, layoutMode}
  })()`)
  const read = () => run(`(() => {
    const el = s => document.querySelector(s), box = s => el(s)?.getBoundingClientRect()
    const preview = el('#preview'), style = getComputedStyle(preview)
    const title = document.createRange()
    title.selectNodeContents(el('#preview h1'))
    const right = box('.ai-chat-panel')?.left ?? innerWidth
    const fits = node => {
      const r = node.getBoundingClientRect()
      return r.width > 0 && r.left >= right - 1 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight
    }
    return {
      left: box('#sidebar').width, right: box('#right-panes').width,
      editor: box('#editor-pane').width, preview: box('#preview-pane').width,
      net: preview.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      titleLines: new Set([...title.getClientRects()].map(r=>r.top)).size,
      fits: box('#doc-wrap').right <= right + 1 && [...document.querySelectorAll('.ai-chat-panel textarea, .ai-chat-panel header button')].every(fits),
      previewTop: el('#preview-scroll').scrollTop, editorTop: __features.editor.view.scrollDOM.scrollTop,
    }
  })()`)
  const launch = async () => {
    await run('document.querySelector("#btn-ai-reader").click()')
    await until('!!document.querySelector(".ai-chat-panel") && document.querySelector(".ai-chat-panel").getAnimations().length===0')
    await pause(180)
  }
  const ask = async () => {
    const count = received.length
    await launch()
    assert.equal(await run(`document.querySelector('.model-composer textarea').value`), '')
    assert.equal(received.length, count)
    await enterQuestion('请解释选文')
    await run(`document.querySelector('.model-composer .model-primary').click()`)
    await finishChat()
    assert.equal(received.length, count + 1)
  }
  const note = '# 写在雨停以前\n\n- [ ] 补一张照片\n\n#散文 #雨天\n\n' + '这是一段沿着堤岸慢慢散步的文字。'.repeat(6).concat('\n\n').repeat(65)
  await resize(1000)
  await edit(note)
  await until('document.querySelector("#preview h1")?.textContent === "写在雨停以前"')
  await run(`(() => {
    const state=__features.getState()
    Object.assign(state.collapsed, {editor:false,preview:false,sidebar:false,outline:false,rightRail:false})
    Object.assign(state.widths, {editor:520,sidebar:224})
    window.dispatchEvent(new Event('resize'))
    getSelection().removeAllRanges()
    document.getElementById('btn-ai-reader').focus()
  })()`)
  await select(0, 0)
  await pause(250)
  const original = await read(), settings = await layout()
  await launch()
  for (const width of [1000, 1200, 1360, 1320, 1280, 1240, 1120, 1000, 901, 880, 780, 1000]) {
    await resize(width)
    const m = await read()
    assert.ok(m.fits && m.net >= 360 && m.titleLines === 1, width + ' ' + JSON.stringify(m))
    if (width === 1360) assert.ok(m.editor >= 360, 'wide windows should keep both document panes')
    if (width === 1000) assert.equal(m.editor, 0)
  }
  await closeChat(); await pause(260)
  assert.deepEqual(await layout(), settings)
  assert.deepEqual(await read(), original)
  check('chat reserves readable space through continuous resizing and restores the original panel widths')

  // Trusted pointer events also exercise capture, native text selection and
  // Chromium's double-click handling at the actual left edge of the panel.
  const input = window.webContents.debugger
  const mouse = (type, x, clickCount = 1) => input.sendCommand('Input.dispatchMouseEvent', {
    type, x, y: 300, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount,
  })
  const key = async (key, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) await input.sendCommand('Input.dispatchKeyEvent', { type, key, code: key, modifiers })
  }
  const chatWidth = () => run('document.querySelector(".ai-chat-panel").offsetWidth')
  const edge = () => run('Math.round(document.querySelector(".ai-chat-panel").getBoundingClientRect().left)')
  const drag = async (delta, cancel = false) => {
    const x = await edge()
    await mouse('mousePressed', x)
    await mouse('mouseMoved', x - delta)
    await pause(80)
    if (cancel) await key('Escape')
    await mouse('mouseReleased', x - delta)
    await pause(100)
  }
  const autoWidth = async () => {
    const x = await edge()
    for (const n of [1, 2]) {
      await mouse('mousePressed', x, n)
      await mouse('mouseReleased', x, n)
    }
    await pause(90)
  }
  const controlsFit = () => run(`(() => {
    const panel = document.querySelector('.ai-chat-panel')
    const rect = panel.getBoundingClientRect()
    const visible = [...panel.querySelectorAll('header button, textarea, .model-composer button')].filter(n => !n.hidden)
    return panel.scrollWidth <= panel.clientWidth && visible.every(n => {
      const r = n.getBoundingClientRect()
      return r.width && r.left >= rect.left && r.right <= rect.right && r.top >= rect.top && r.bottom <= rect.bottom
    })
  })()`)
  window.setContentSize(2494, 1371)
  await until('innerWidth === 2494')
  await launch()
  await enterQuestion('这条草稿要保留')
  assert.equal(await chatWidth(), 420)
  await drag(300)
  assert.equal(await chatWidth(), 720)
  assert.equal(await run('getSelection().toString()'), '')
  const divider = `document.querySelector('#resizer-chat[role="separator"][tabindex="0"]')`
  assert.equal(await run(divider + '.getAttribute("aria-valuenow")'), '720')
  await run(divider + '.focus()')
  await key('ArrowLeft')
  assert.equal(await chatWidth(), 728)
  await key('ArrowRight', 8)
  assert.equal(await chatWidth(), 696)
  await drag(100, true)
  assert.equal(await chatWidth(), 696)
  for (const width of [1200, 1000]) {
    await resize(width)
    const m = await read()
    assert.ok(m.net >= 360 && m.fits && await controlsFit(), JSON.stringify(m))
    assert.ok(await chatWidth() < width - 400)
  }
  // Changing paper margins while already at the limit must clamp immediately,
  // without needing a window resize or overwriting the preferred width.
  const setPadding = value => run(`(() => {
    const field = document.getElementById("reading-padding")
    field.valueAsNumber = ${value}
    field.dispatchEvent(new Event('input'))
  })()`)
  const padding = await run('__features.getState().readingPadding')
  await setPadding(64)
  assert.equal(await chatWidth(), 504)
  assert.ok((await read()).net >= 360 && await controlsFit())
  await setPadding(padding)
  await run('document.getElementById("chat-pane-switch").click()')
  assert.ok((await read()).editor >= 432 && await controlsFit())
  await run('document.getElementById("chat-pane-switch").click()')
  await closeChat()
  assert.equal(await run('!!document.querySelector("#resizer-chat")'), false)
  await resize(2494)
  await launch()
  assert.equal(await chatWidth(), 696)
  assert.equal(await run('document.querySelector(".model-composer textarea").value'), '这条草稿要保留')
  await autoWidth()
  assert.equal(await chatWidth(), 420)
  await resize(1000)
  assert.equal(await chatWidth(), 340)
  await endChat()
  assert.deepEqual(await layout(), settings)
  check('chat divider drags 420 to 720, supports keyboard and cancel, restores a clamped preference and resets to automatic')

  // The same character should stay in sight even inside a single long
  // paragraph, including when closing midway through a captured gesture.
  await resize(2494)
  await launch()
  setMode('long')
  await enterQuestion('请给一段长回答')
  const submit = () => run('document.querySelector(".model-composer .model-primary").click()')
  await submit()
  await finishChat()
  const marker = (align = false) => run(`(() => {
    const log = document.querySelector('.model-messages')
    const node = log.querySelector('.model-answer p').firstChild
    const range = document.createRange()
    range.setStart(node, 2000)
    range.setEnd(node, 2001)
    const distance = () => range.getBoundingClientRect().top - log.getBoundingClientRect().top
    if (${align}) log.scrollTop += distance()
    return distance()
  })()`)
  await marker(true)
  await drag(300)
  assert.ok(Math.abs(await marker()) < 30, 'the current line must not jump to the end of the answer')
  const startX = await edge()
  await mouse('mousePressed', startX)
  await mouse('mouseMoved', startX + 200)
  await until('document.querySelector(".ai-chat-panel").offsetWidth === 520')
  await closeChat()
  await mouse('mouseReleased', startX + 200)
  await launch()
  assert.equal(await chatWidth(), 720)
  assert.ok(Math.abs(await marker()) < 30, 'save the offset for the committed width on fold')
  await run(divider + '.focus()')
  await key('Enter')
  assert.equal(await chatWidth(), 420)
  await resize(1000)
  setMode('slow')
  await enterQuestion('停止后保留草稿')
  await submit()
  await until('document.querySelector(".model-message:last-child .model-answer")?.textContent.trim() === "partial"')
  await drag(120)
  assert.ok(await controlsFit())
  await run(`[...document.querySelectorAll('.model-composer button')].find(b => b.textContent === '停止').click()`)
  await until('document.querySelector(".model-composer textarea:enabled")?.value === "停止后保留草稿"')
  setMode('normal')
  await autoWidth()
  await endChat()
  check('resizing and interrupted drags retain long-answer position, stop stays visible and the draft returns')


  await run(`(() => {
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('#preview h1'))
    getSelection().removeAllRanges(); getSelection().addRange(range)
  })()`)
  await ask()
  await drag(120)
  assert.equal(await chatWidth(), 460)
  assert.ok((await read()).net >= 360)
  assert.ok(await run(`getSelection().toString() === '写在雨停以前' || CSS.highlights.has('inkleaf-chat-selection')`))
  await run(`document.getElementById('chat-pane-switch').click()`)
  assert.equal((await read()).preview, 0)
  await run(`document.getElementById('chat-pane-switch').click()`)
  assert.ok((await read()).net >= 360)
  const sent = received.length
  await run("localStorage.setItem('inkleaf:translation:auto','true')")
  await closeChat(); await pause(300)
  assert.equal(await run('getSelection().toString()'), '写在雨停以前')
  assert.equal(received.length, sent, 'Restoring a selection must not trigger an automatic translation')
  await run("localStorage.removeItem('inkleaf:translation:auto')")
  await run('getSelection().removeAllRanges()')
  await launch(); await autoWidth(); await endChat(); await pause(300)
  assert.equal(received.length, sent)
  check('a preview question retains its excerpt through temporary pane switching and closing')

  await run(`(() => {
    const v = __features.editor.view
    v.dispatch({changes:{from:v.state.doc.length,insert:'尚未保存'}})
    v.focus()
    const line = v.state.doc.line(35)
    v.dispatch({selection:{anchor:line.from, head:line.from+5},scrollIntoView:true})
  })()`)
  await pause(450)
  // Compare actual text positions. Wrapped lines outside the virtual viewport
  // can change their estimated height without moving the text on screen.
  const textPosition = () => run(`(() => {
    const view = __features.editor.view, scroller = view.scrollDOM
    const top = scroller.getBoundingClientRect().top
    const first = view.lineBlockAtHeight(scroller.scrollTop + 8)
    const selection = view.coordsAtPos(view.state.selection.main.from)
    return { first: first.from, offset: scroller.scrollTop - first.top,
      selectionY: selection && selection.top - top, height: scroller.clientHeight }
  })()`)
  const before = await read(), selection = await run('__features.editor.sourceSelection()')
  const start = await textPosition()
  assert.ok(before.editorTop > 0 && before.previewTop > 0, JSON.stringify(before))
  await ask()
  await drag(80)
  assert.equal(await chatWidth(), 420)
  const active = await read()
  assert.ok(active.editor >= 420 && active.preview === 0 && active.fits, JSON.stringify(active))
  await closeChat(); await pause(350)
  assert.deepEqual(await run('__features.editor.sourceSelection()'), selection)
  const after = await read(), end = await textPosition()
  const positions = JSON.stringify({before, after, start, end})
  assert.equal(end.first, start.first, positions)
  assert.ok(Math.abs(start.offset - end.offset) <= 2, positions)
  assert.ok([start, end].every(p => p.selectionY != null && p.selectionY >= 0 && p.selectionY < p.height), positions)
  assert.ok(Math.abs(start.selectionY - end.selectionY) <= 2, positions)
  assert.ok(Math.abs(before.previewTop - after.previewTop) <= 2, positions)
  console.log('Restored editor and preview', positions)
  assert.equal(await run('__features.editor.getContent()'), note + '尚未保存')
  assert.deepEqual(await layout(), settings)
  check('an editor question keeps its source pane, editor range, unsaved changes and both scroll offsets')

  // Each width wraps the same text differently. The tab must store its
  // normal-layout offset, even if we leave it while the chat is visible.
  await launch(); await autoWidth(); await endChat()
  await select(0, 0)
  await edit('# 从北岸回家的路。\n\n' + '堤岸旁的一行小字，和远去的船一起消失在视野里。'.repeat(3).concat('\n\n').repeat(100))
  await pause(350)
  await run(`document.getElementById('preview-scroll').scrollTop = 2150`)
  await pause(250)
  const normal = (await read()).previewTop, count = received.length
  await launch(); await citeDocument(); await enterQuestion('读到这里，先记下问题')
  const withChat = (await read()).previewTop
  assert.ok(Math.abs(normal - withChat) > 100, JSON.stringify({normal, withChat}))
  for (const path of [other, file]) {
    await run(`__features.openFile(${JSON.stringify(path)}, {newTab:true})`)
    await pause(250)
    assert.equal(await run('__features.runtime.currentFile'), path)
  }
  assert.ok(Math.abs((await read()).previewTop - normal) <= 2)
  await launch()
  assert.ok(Math.abs((await read()).previewTop - withChat) <= 2)
  assert.equal(await run("document.querySelector('.model-composer textarea').value"), '读到这里，先记下问题')
  assert.equal(received.length, count)
  check('switching tabs from a rewrapped chat restores both the original and the chat reading positions')
}
