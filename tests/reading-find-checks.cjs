const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

module.exports = async ({ lib, openOutlineFile, run, until, switchLayout, checks, win }) => {
  const file = path.join(lib, '阅读查找.md'), other = path.join(lib, '第二篇.md')
  await fs.writeFile(file, '# 测试\n\n测**试**\n\n测\n\n试\n\n' + '远方的灯塔。\n\n'.repeat(85) + '测试 [A+B]。')
  const wide = '|标题'.repeat(60) + '|末尾|\n' + '|---'.repeat(61) + '|\n' + '|内容'.repeat(60) + '|右边界|'
  await fs.writeFile(other, '# 测试\n\n另一篇测试\n\n' + wide)
  await switchLayout('writing')
  await openOutlineFile(file)
  const input = win.webContents.debugger, attached = input.isAttached()
  if (!attached) input.attach('1.3')
  await input.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const press = async (key, code, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
      await input.sendCommand('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: code, modifiers })
    }
  }
  const find = () => press('f', 70, process.platform === 'darwin' ? 4 : 2)
  const escape = () => press('Escape', 27)
  const type = text => input.sendCommand('Input.insertText', { text })
  const bar = 'document.getElementById("reading-find")'
  const focused = 'document.activeElement?.id==="reading-find-input"'
  const count = 'document.getElementById("reading-find-count").textContent'
  const hit = '[...CSS.highlights.get("inkleaf-find-current")][0]'
  const top = '__layout.previewScroll.scrollTop'
  await run('__layout.editor.focus()')
  const original = await run('__layout.editor.getContent()')
  await type('临时插入')
  await until('__layout.editor.getContent().includes("临时插入")')
  await press('z', 90, process.platform === 'darwin' ? 4 : 2)
  assert.equal(await run('__layout.editor.getContent()'), original)
  await find()
  await until('!!document.querySelector(".cm-search")')
  const controls = await run(`(() => {
    const panel = document.querySelector('.cm-search')
    const editor = document.querySelector('#editor-host')
    const original = editor.style.maxWidth
    try {
      editor.style.maxWidth = '260px'
      const fields = [...panel.querySelectorAll('.cm-textfield')]
      const captions = [...panel.querySelectorAll('.cm-button, label')]
      const tray = panel.closest('.cm-panels')
      return {
        fields: fields.map(field => [field.placeholder, field.getAttribute('aria-label')]),
        captions: captions.map(control => control.textContent.trim()),
        close: panel.querySelector('[name=close]').getAttribute('aria-label'),
        fits: panel.clientWidth <= 260 && panel.scrollWidth <= panel.clientWidth &&
          tray.scrollHeight <= tray.clientHeight + 1 &&
          captions.every(control => control.clientWidth > 0 && control.scrollWidth <= control.clientWidth + 1)
      }
    } finally { editor.style.maxWidth = original }
  })()`)
  assert.deepEqual(controls.fields, [['查找', '查找'], ['替换', '替换']])
  assert.deepEqual(controls.captions, ['下一个', '上一个', '全选匹配项', '区分大小写', '正则表达式', '全字匹配', '替换', '全部替换'])
  assert.equal(controls.close, '关闭')
  assert.ok(controls.fits, 'Chinese search and replace controls must fit a narrow editor')
  // Exercise the system clipboard inside CI's isolated X display only.
  if (process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true') {
    await type('核对焦点')
    await run('document.querySelector(".cm-search [name=search]").select()')
    await press('c', 67, 2)
    await run('document.querySelector(".cm-search [name=replace]").focus()')
    await press('v', 86, 2)
    await until('document.activeElement.value === "核对焦点"')
    assert.equal(await run('__layout.editor.getContent()'), original)
    checks.push('Ctrl+C and Ctrl+V target focused editor search fields without changing the document')
  }
  checks.push('editor Find opens from the focused source and Chinese controls fit at 260px')
  await escape()
  await until('!document.querySelector(".cm-search")')
  await switchLayout('reading')
  await until('__layout.preview.querySelector("h1")?.textContent==="测试"')
  const pos = await run('(() => {const r=__layout.preview.querySelector("h1").getBoundingClientRect();return {x:r.left+10,y:r.top+10}})()')
  for (const type of ['mousePressed', 'mouseReleased']) {
    await input.sendCommand('Input.dispatchMouseEvent', { type, ...pos, button:'left', clickCount:1 })
  }
  await find()
  assert.ok(await run(focused), 'Clicking reading text then pressing Find must focus the document search box')
  assert.ok(await run('!document.querySelector("#editor-pane").offsetWidth && !document.querySelector("dialog[open]")'))
  const html = await run('__layout.preview.innerHTML')
  await type('测试')
  await until(count + '==="1 / 3"')
  await run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true}))')
  assert.equal(await run(count), '1 / 3')
  await press('Enter', 13)
  await until(count + '==="2 / 3"')
  assert.equal(await run(hit + '.toString()'), '测试')
  await press('Enter', 13, 8)
  assert.equal(await run(count), '1 / 3')
  await run('document.querySelector("#reading-find-prev").click()')
  await until(count + '==="3 / 3" && ' + top + '>1000')
  assert.ok(await run(hit + '.getBoundingClientRect().bottom < ' + bar + '.getBoundingClientRect().top'))
  await run('document.querySelector("#reading-find-next").click()')
  await until(count + '==="1 / 3" && ' + top + '<100')
  await find()
  await type('不在本篇')
  await until(count + '==="无匹配" && document.getElementById("reading-find-next").disabled')
  assert.equal(await run('CSS.highlights.has("inkleaf-find-current")'), false)
  await find()
  await type('[a+b]')
  await until(count + '==="1 / 1" && ' + top + '>1000')
  const scroll = await run(top)
  await escape()
  await until(bar + '.hidden && document.activeElement===__layout.previewScroll')
  assert.equal(await run(top), scroll)
  assert.equal(await run('__layout.preview.innerHTML'), html)
  assert.equal(await run('CSS.highlights.has("inkleaf-find-current")'), false)
  checks.push('Find follows editor/reader focus, counts only current text across markup, wraps in both directions, respects IME and restores scroll and focus')

  await run('document.getElementById("btn-reading-find").click()')
  await until(focused)
  await openOutlineFile(other)
  await until(bar + '.hidden && __layout.preview.textContent.includes("另一篇")')
  await switchLayout('immersive')
  await run('__layout.previewScroll.focus()')
  await find()
  await until(focused)
  await type('测试')
  await until(count + '==="1 / 2"')
  await run('__layout.preview.append(Object.assign(document.createElement("p"), {textContent:"测试".repeat(1001)}))')
  await until(count + '==="1 / 1003"')
  await press('Enter', 13, 8)
  await until(count + '==="1003 / 1003"')
  assert.equal(await run(hit + '.toString()'), '测试')
  await run('__layout.preview.lastElementChild.remove()')
  await until(count + '==="2 / 2"')
  await find()
  await type('右边界')
  await until(count + '==="1 / 1"')
  const table = '__layout.preview.querySelector("table")'
  assert.ok(await run(table + '.scrollLeft>0 && ' + hit + '.getBoundingClientRect().right<=' + table + '.getBoundingClientRect().right'))
  await press('Tab', 9)
  await until('document.activeElement.id==="reading-find-prev" && !!document.querySelector("[role=tooltip]:popover-open")')
  await escape()
  assert.ok(await run(bar + '.hidden && document.body.matches(".immersive") && document.activeElement===__layout.previewScroll'))
  await switchLayout('custom')
  await run('document.dispatchEvent(new CustomEvent("mdr-test-command",{detail:{id:"search"}}))')
  await until('document.querySelector("dialog[open]")?.textContent.includes("书库搜索与替换")')
  assert.ok(await run(bar + '.hidden'))
  await run('document.querySelector("dialog[open]").close()')
  if (!attached) input.detach()
  checks.push('Reader search refreshes live content, navigates past 1000 hits and reveals far columns in wide tables')
  checks.push('Reader search resets across documents, Escape dismisses find with a tooltip open, and immersive mode and library search stay independent')
}
