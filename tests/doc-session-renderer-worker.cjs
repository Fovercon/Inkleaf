const assert = require('node:assert/strict')
const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('node:path')
const { guardDocumentWindow, reloadDocumentWindow } = require(path.join(path.dirname(process.argv[2]), 'document-window.cjs'))
app.setPath('userData', process.argv[4])
app.on('window-all-closed', () => {})
const ROOT = '/doc-session-fixture'
const A = ROOT + '/A.md', B = ROOT + '/B.md', C = ROOT + '/C.md'
const contexts = new Map(), checks = []
const contextFor = event => {
  const context = contexts.get(event.sender.id)
  assert.ok(context, 'IPC came from an unexpected renderer')
  return context
}
ipcMain.handle('doc-regression:session', event => contextFor(event).session)
ipcMain.handle('doc-regression:setSession', (event, session) => { contextFor(event).session = session })
ipcMain.handle('doc-regression:files', async event => {
  const context = contextFor(event)
  const wait = context.pauseFileList
  if (wait) {
    context.pauseFileList = null
    await wait
    context.deferredFileListReturned = true
  }
  return [...context.files.keys()]
})
ipcMain.handle('doc-regression:tree', event => {
  const context = contextFor(event)
  return context.closedLibrary ? [] : [...context.files.keys()].map(path => ({ path, name: path.split('/').pop(), type: 'file' }))
})
ipcMain.handle('doc-regression:closeLibrary', event => { contextFor(event).closedLibrary++ })
ipcMain.handle('doc-regression:read', async (event, path) => {
  const context = contextFor(event)
  context.reads.push(path)
  if (context.pauseRead?.path === path) await context.pauseRead.gate
  if (!context.files.has(path)) throw Error('Missing file: ' + path)
  return context.files.get(path)
})
ipcMain.handle('doc-regression:write', async (event, path, content, expected) => {
  const context = contextFor(event)
  context.attempts.push({ path, content })
  if (context.failWrites && path !== context.copyTarget) throw Error('disk full')
  if (context.pauseWrite) {
    const gate = context.pauseWrite
    context.pauseWrite = null
    await gate
  }
  const disk = context.files.get(path) ?? null
  if (expected !== undefined && expected !== disk) return { disk }
  context.writes.push({ path, content })
  context.files.set(path, content)
})
ipcMain.handle('doc-regression:rename', async (event, oldPath, newPath) => {
  const context = contextFor(event)
  context.renameAttempts++
  if (context.pauseRename) await context.pauseRename
  for (const [path, content] of [...context.files]) {
    if (path === oldPath || path.startsWith(oldPath + '/')) {
      context.files.set(newPath + path.slice(oldPath.length), content)
      context.files.delete(path)
    }
  }
  return { ok: true }
})
ipcMain.handle('doc-regression:trash', (event, path) => {
  const context = contextFor(event)
  context.trashAttempts++
  for (const key of [...context.files.keys()]) if (key === path || key.startsWith(path + '/')) context.files.delete(key)
})
ipcMain.handle('doc-regression:exists', async (event, path) => {
  const context = contextFor(event)
  if (context.pauseExists) {
    context.pauseExists.requested = path
    await context.pauseExists.gate
  }
  return context.files.has(path)
})
ipcMain.handle('doc-regression:confirm', (event, options) => {
  const context = contextFor(event)
  context.dialogs.push(options)
  return options.title === '移到废纸篓'
})
ipcMain.handle('doc-regression:saveFailure', (event, detail) => {
  const context = contextFor(event)
  context.dialogs.push({ detail })
  if (context.choice === 'retry') context.failWrites = false
  return context.choice ?? 'stay'
})
ipcMain.handle('doc-regression:savePath', (event, _dir, _name, mode) => mode === 'copy' ? contextFor(event).copyTarget ?? null : contextFor(event).newTarget ?? null)
ipcMain.handle('doc-regression:resolve', (event, name) => {
  const paths = [...contextFor(event).files.keys()]
  return paths.find(path => path.split('/').pop().replace(/\.md$/, '') === name) || null
})
const run = (window, code) => window.webContents.executeJavaScript(code)
const snapshot = window => run(window, 'window.__docRegression.snapshot()')
const idle = window => run(window, 'window.__docRegression.waitIdle()')
const open = (window, path, newTab = false) => run(window, 'window.__docRegression.openFile(' + JSON.stringify(path) + ', {newTab:' + newTab + '})')
const type = (window, text) => run(window, 'window.__docRegression.editor.typeText(' + JSON.stringify(text) + ')')
const delay = (window, milliseconds = 350) => run(window, 'new Promise(resolve => setTimeout(resolve, ' + milliseconds + '))')
async function until(predicate, description = 'an IPC boundary', timeout = 1000) {
  const deadline = Date.now() + timeout
  do {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  } while (Date.now() < deadline)
  throw Error('Timed out waiting for ' + description)
}
async function scenario(name, session, exercise, customFiles = []) {
  const window = new BrowserWindow({
    width: 1200, height: 780, show: false,
    webPreferences: { preload: process.argv[3], sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  })
  const id = window.webContents.id
  window.webContents.on('console-message', (_e, level, message) => { if (level >= 3 && message.includes('Uncaught')) console.error(message) })
  guardDocumentWindow(window)
  const context = {
    session, files: new Map([[A, '# A document\nA ORIGINAL'], [B, '# B document\nB ORIGINAL'], [C, '# C document\nC ORIGINAL'], ...customFiles]),
    reads: [], writes: [], attempts: [], dialogs: [], failWrites: false, pauseWrite: null,
    pauseRead: null, pauseRename: null, renameAttempts: 0, trashAttempts: 0, closedLibrary: 0,
  }
  contexts.set(id, context)
  const ready = new Promise(resolve => {
    const handler = event => {
      if (event.sender.id === id) { ipcMain.removeListener('doc-regression:ready', handler); resolve() }
    }
    ipcMain.on('doc-regression:ready', handler)
  })
  try {
    await window.loadFile(process.argv[2])
    await ready
    await idle(window)
    assert.equal(await run(window, 'window.mdr.sandboxed'), true)
    await exercise(window, context)
    checks.push(name)
    console.log('DOC_SESSION_CASE PASS ' + name)
  } finally {
    if (!window.isDestroyed()) window.destroy()
    contexts.delete(id)
  }
}
app.whenReady().then(async () => {
  const deadline = setTimeout(() => { console.error('DOC_SESSION_UI FAIL timeout'); app.exit(1) }, 65000)
  const clickConflict = (window, label) => run(window, `(async () => {
    const until = performance.now() + 3000
    for (;;) {
      const b = Array.from(document.querySelectorAll('dialog[open] button')).find(el => el.textContent === ${JSON.stringify(label)} && !el.disabled)
      if (b) { b.click(); return }
      if (performance.now() > until) throw Error('Missing conflict action')
      await new Promise(r => setTimeout(r, 25))
    }
  })()`)
  const tabLabels = window => run(window, `Array.from(document.querySelectorAll('.doc-tab'), tab => {
    const dir = tab.querySelector('.tab-directory')
    const close = tab.querySelector('.tab-close')
    return {
      name: tab.querySelector('.tab-name').textContent,
      dir: dir?.textContent ?? '', visible: dir?.clientWidth > 0 && dir.scrollWidth <= dir.clientWidth &&
        dir.getBoundingClientRect().right <= close.getBoundingClientRect().left && tab.scrollWidth <= tab.clientWidth,
      label: tab.getAttribute('aria-label'), close: close.getAttribute('aria-label'),
      title: tab.title || tab.dataset.tooltip, active: tab.getAttribute('aria-selected') === 'true' && tab.classList.contains('active'),
      dirty: tab.classList.contains('dirty'),
    }
  })`)
  await scenario('new-document-title-uses-confirmed-path-once', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    const create = async target => {
      context.newTarget = target
      await run(window, 'window.__docRegression.newFileAction()')
      await idle(window)
    }
    const assertTitle = async (file, title) => {
      const source = '# ' + title + '\n\n'
      const state = await snapshot(window)
      assert.equal(state.currentFile, file)
      assert.equal(context.files.get(file), source)
      assert.equal(state.content, source)
      assert.deepEqual(await run(window, '[document.querySelector("#preview h1")?.textContent, document.querySelector("#outline .ol-text")?.textContent]'), [title, title])
    }
    await create(null)
    assert.equal(context.attempts.length, 0)
    assert.equal((await snapshot(window)).currentFile, A)
    const note = ROOT + '/写在雨停以前.md'
    await create(note)
    await assertTitle(note, '写在雨停以前')
    await run(window, 'window.__docRegression.saveAllDocuments()')
    await open(window, B)
    await open(window, note)
    await assertTitle(note, '写在雨停以前')
    await run(window, 'window.__docRegression.editor.replaceContent("# 自定标题")')
    await run(window, 'window.__docRegression.saveAllDocuments()')
    await run(window, 'window.__docRegression.tree.applyRename(' + JSON.stringify(note) + ', "改名.md")')
    await idle(window)
    assert.equal(context.files.get(ROOT + '/改名.md'), '# 自定标题')
    assert.equal((await snapshot(window)).content, '# 自定标题')
    for (const ext of ['md', 'MARKDOWN', 'mdx']) {
      const file = ROOT + '/资料/周报.v2.' + ext
      await create(file)
      await assertTitle(file, '周报.v2')
    }
    const previous = context.files.get(A)
    await create(A)
    assert.equal(context.files.get(A), previous, 'never overwrite a document while creating a blank one')
    await until(() => context.dialogs.some(d => d.message.includes('已有文件')), 'name conflict explanation')
  })
  const route = ROOT + '/步行路线.md', notes = ROOT + '/资料/步行路线.md'
  await scenario('same-name-tabs-follow-move-rename-reorder-and-close',
    { libraryRoot: ROOT, tabs: [route, notes, C], activeIndex: 2, lastFile: C }, async window => {
      const labels = await tabLabels(window)
      assert.deepEqual(labels.map(t => [t.name, t.dir, t.active]), [
        ['步行路线.md', '根目录', false], ['步行路线.md', '资料', false], ['C.md', '', true],
      ])
      assert.deepEqual(labels.map(t => t.title), [route, notes, C])
      for (const t of labels.slice(0, 2)) {
        assert.ok(t.visible && t.label.includes(t.dir) && t.close.includes(t.dir))
      }
      await run(window, "document.querySelectorAll('.doc-tab')[1].click()"); await idle(window)
      await type(window, 'LOCAL')
      const edited = (await tabLabels(window))[1]
      assert.ok(edited.active && edited.dirty && edited.visible)
      assert.match(edited.label, /步行路线.md.*资料.*未保存/)
      await run(window, 'window.__docRegression.saveAllDocuments()')
      window.webContents.debugger.attach('1.3')
      await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
      await run(window, "document.querySelectorAll('.doc-tab')[1].focus()")
      await until(async () => await run(window, "document.querySelector('#ink-button-tooltip:popover-open')?.textContent") === notes,
        'full path on keyboard focus')
      window.webContents.debugger.detach()
      await run(window, `(() => {
        const tab = document.querySelectorAll('.doc-tab')[1]
        tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }))
      })()`)
      await idle(window)
      assert.deepEqual((await tabLabels(window)).map(t => t.dir), ['资料', '根目录', ''])
      const moved = ROOT + '/归档/步行路线.md'
      const mutate = async (method, src, dest) => {
        await run(window, `window.__docRegression.tree.${method}(${JSON.stringify(src)},${JSON.stringify(dest)})`)
        await idle(window)
      }
      await mutate('applyMove', notes, ROOT + '/归档')
      assert.deepEqual((await tabLabels(window)).map(t => t.dir), ['归档', '根目录', ''])
      assert.equal((await tabLabels(window))[0].active, true, 'moved tab stays selected')
      await mutate('applyRename', moved, '另稿.md')
      assert.deepEqual((await tabLabels(window)).map(t => [t.name, t.dir]), [['另稿.md', ''], ['步行路线.md', ''], ['C.md', '']])
      assert.equal((await tabLabels(window))[0].active, true, 'renamed tab stays selected')
      await mutate('applyRename', ROOT + '/归档/另稿.md', '步行路线.md')
      assert.deepEqual((await tabLabels(window)).map(t => t.dir), ['归档', '根目录', ''])
      await run(window, "document.querySelector('.tab-close').click()"); await idle(window)
      const remaining = await tabLabels(window)
      assert.deepEqual(remaining.map(t => t.label), ['步行路线.md', 'C.md'])
      assert.doesNotMatch(remaining[0].close, /根目录/)
    }, [[route, 'Root'], [notes, 'Notes']])
  const repeated = '这是两篇共同标题很长而且容易混淆的步行路线.md'
  const shared = '春季出游计划和沿途风光整理归档第'
  const nested = ['北/资料', '南/资料', shared + '甲组/图片', shared + '乙组/图片']
  const routes = nested.map(dir => ROOT + '/' + dir + '/' + repeated)
  await scenario('same-name-tabs-keep-differences-in-narrow-window',
    { libraryRoot: ROOT, tabs: routes, activeIndex: 0, lastFile: routes[0] }, async window => {
      window.setContentSize(780, 540)
      await until(() => run(window, 'window.innerWidth <= 780'), 'narrow viewport')
      const labels = await tabLabels(window)
      assert.deepEqual(labels.slice(0, 2).map(t => t.dir), ['北/资料', '南/资料'])
      assert.match(labels[2].dir, /甲/)
      assert.match(labels[3].dir, /乙/)
      for (const [i, t] of labels.entries()) {
        assert.ok(t.visible, 'truncated directory ' + t.dir)
        assert.ok(t.label.includes(nested[i]) && t.label.includes(repeated))
        assert.equal(t.title, routes[i])
      }
    }, routes.map(path => [path, '# Route']))
  await scenario('autosave-conflict-pauses-and-copy-protects-both-during-tab-switch', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' LOCAL')
    context.files.set(A, '# External')
    await delay(window, 2200)
    assert.equal(context.files.get(A), '# External')
    assert.equal(await run(window, "document.querySelector('#save-retry').textContent"), '处理冲突…')
    const attempts = context.attempts.length
    await type(window, ' LATER'); await delay(window, 2200)
    assert.equal(context.attempts.length, attempts)
    const switching = open(window, B, true)
    await clickConflict(window, '稍后处理')
    assert.equal(await switching, false); assert.match((await snapshot(window)).content, /LOCAL LATER/)
    const dismissed = open(window, B, true)
    await until(() => run(window, '!!document.querySelector(\'dialog[open][aria-labelledby="conflict-heading"] .tool-close:enabled\')'), 'conflict close button')
    await run(window, 'document.querySelector(\'dialog[aria-labelledby="conflict-heading"] .tool-close\').click()')
    assert.equal(await dismissed, false)
    assert.equal((await snapshot(window)).dirty, true)
    assert.match((await snapshot(window)).content, /LOCAL LATER/)
    assert.equal(context.files.get(A), '# External')
    const retry = open(window, B, true)
    context.copyTarget = ROOT + '/A-copy.md'
    await clickConflict(window, '另存草稿副本…')
    assert.equal(await retry, true)
    assert.match(context.files.get(context.copyTarget), /LOCAL LATER/)
    assert.equal(context.files.get(A), '# External')
    await open(window, A); assert.equal((await snapshot(window)).content, '# External')
  })
  await scenario('manual-save-compares-again-if-external-version-changes-during-review', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' LOCAL')
    context.files.set(A, '# External one')
    window.webContents.send('doc-regression:menu','save')
    await delay(window, 100)
    assert.match(await run(window, "document.querySelector('dialog[open] .tool-diff').textContent"), /External one/)
    context.files.set(A, '# External two')
    await clickConflict(window, '将草稿保存到原文件')
    await delay(window, 80)
    assert.equal(context.files.get(A), '# External two')
    assert.match(await run(window, "document.querySelector('dialog[open] .tool-diff').textContent"), /External two/)
    await clickConflict(window, '将草稿保存到原文件'); await idle(window)
    assert.match(context.files.get(A), /LOCAL/)
    assert.equal((await snapshot(window)).dirty, false)
  })
  await scenario('externally-removed-dirty-tab-survives-native-close-cancel-and-copy', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true)
    await type(window, ' RESCUE')
    context.files.delete(B)
    window.webContents.send('doc-regression:fs', { path: B, event: 'unlink' })
    await delay(window); await idle(window)
    assert.match((await snapshot(window)).content, /RESCUE/)
    window.close(); await clickConflict(window, '稍后处理'); await idle(window)
    assert.equal(window.isDestroyed(), false)
    context.copyTarget = ROOT + '/B-rescued.md'
    const close = run(window, 'window.__docRegression.closeTabUi(1)')
    await clickConflict(window, '另存草稿副本…'); await close
    assert.match(context.files.get(context.copyTarget), /RESCUE/); assert.equal(context.files.has(B),false)
    assert.deepEqual((await snapshot(window)).paths, [A])
    assert.equal(await run(window, `JSON.parse(localStorage.getItem('mdr.ui.v1')).recentOpenedAt[${JSON.stringify(B)}]`), undefined)
  })
  await scenario('opening-an-externally-removed-inactive-draft-keeps-buffer-until-copied', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true)
    await run(window, `(() => {
      const tab = window.__docRegression.tabs.get(0)
      tab.dirty = true; tab.editorJSON.doc += ' CACHED DRAFT'
    })()`)
    context.files.delete(A)
    const first = open(window, A)
    await clickConflict(window, '稍后处理'); assert.equal(await first, false)
    assert.deepEqual((await snapshot(window)).paths, [A, B])
    context.copyTarget = ROOT + '/A-rescued.md'
    const second = open(window, A)
    await clickConflict(window, '另存草稿副本…'); assert.equal(await second, false)
    assert.deepEqual((await snapshot(window)).paths, [B])
    assert.match(context.files.get(context.copyTarget), /CACHED DRAFT/)
    assert.equal(context.files.has(A), false)
  })
  await scenario('identical-external-and-local-edits-converge-on-save-or-watch', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' MATCH')
    const draft = (await snapshot(window)).content
    context.files.set(A, draft)
    await run(window, 'window.__docRegression.saveAllDocuments()')
    assert.equal((await snapshot(window)).dirty, false)
    assert.equal(context.writes.length, 0)
    await type(window, ' AGAIN')
    context.files.set(A, 'different')
    window.webContents.send('doc-regression:fs', { path: A, event: 'change' })
    await delay(window); await idle(window)
    assert.equal(await run(window, "document.getElementById('save-retry').hidden"), false)
    context.files.set(A, (await snapshot(window)).content)
    window.webContents.send('doc-regression:fs', { path: A, event: 'change' })
    await delay(window); await idle(window)
    assert.equal((await snapshot(window)).dirty, false)
    assert.equal(await run(window, "document.getElementById('save-retry').hidden"), true)
    assert.equal(context.writes.length, 0)
  })
  await scenario('atomic-file-recreation-resumes-a-draft-and-refreshes-an-open-conflict', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    const baseline = context.files.get(A)
    const recentDate = () => run(window, `JSON.parse(localStorage.getItem('mdr.ui.v1')).recentOpenedAt[${JSON.stringify(A)}]`)
    const openedAt = await recentDate()
    assert.ok(openedAt > 0)
    await type(window, ' LOCAL')
    context.files.delete(A)
    window.webContents.send('doc-regression:fs', { path: A, event: 'unlink' })
    await delay(window); await idle(window)
    context.files.set(A, baseline)
    window.webContents.send('doc-regression:fs', { path: A, event: 'add' })
    await delay(window); await idle(window)
    assert.equal(await recentDate(), openedAt, 'a retained draft must keep its original opening time after recreation')
    assert.equal(await run(window, "document.getElementById('save-retry').hidden"), true)
    await delay(window, 2100)
    assert.match(context.files.get(A), /LOCAL/)
    assert.equal((await snapshot(window)).dirty, false)
    await type(window, ' NEW')
    context.files.delete(A)
    window.webContents.send('doc-regression:menu', 'save')
    await delay(window, 100)
    assert.match(await run(window, "document.querySelector('dialog[open] .tool-hint').textContent"), /已被移除/)
    context.files.set(A, 'new external baseline')
    await clickConflict(window, '重新对比'); await delay(window, 60)
    assert.match(await run(window, "document.querySelector('dialog[open] .tool-diff').textContent"), /new external baseline/)
    await clickConflict(window, '将草稿保存到原文件'); await idle(window)
    assert.match(context.files.get(A), /LOCAL NEW/)
  })
  await scenario('native-quit-and-window-close-retain-unsaved-work-until-retry', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' KEEP MY DRAFT')
    context.failWrites = true
    app.quit()
    await until(() => context.dialogs.length === 1)
    await idle(window)
    assert.equal(window.isDestroyed(), false)
    assert.equal((await snapshot(window)).dirty, true)
    assert.match(context.dialogs[0].detail, /disk full/)
    await type(window, ' AND THIS')
    context.failWrites = false
    let release
    context.pauseWrite = new Promise(resolve => { release = resolve })
    window.close()
    await until(() => context.attempts.length === 2)
    assert.equal(window.isDestroyed(), false)
    release()
    await until(() => window.isDestroyed())
    assert.match(context.files.get(A), /KEEP MY DRAFT AND THIS/)
  })
  await scenario('close-interrupts-target-read-but-waits-for-active-and-cached-drafts', { libraryRoot: ROOT, lastFile: C }, async (window, context) => {
    await open(window, A, true)
    await run(window, `(() => {
      const tab = window.__docRegression.tabs.get(0)
      tab.dirty = true; tab.editorJSON.doc += ' HIDDEN DRAFT'
    })()`)
    let finishRead, finishWrite
    context.pauseRead = { path: B, gate: new Promise(resolve => { finishRead = resolve }) }
    context.pauseWrite = new Promise(resolve => { finishWrite = resolve })
    try {
      await run(window, 'void window.__docRegression.openFile(' + JSON.stringify(B) + ')')
      await until(() => context.reads.includes(B))
      await type(window, ' DURING READ')
      window.close(); window.close()
      await until(() => context.attempts.length === 1, 'close to start saving without waiting for B')
      assert.equal(context.attempts[0].path, A)
      assert.equal(window.isDestroyed(), false)
      assert.equal(context.writes.length, 0)
      finishWrite()
      await until(() => window.isDestroyed(), 'close after both drafts have been saved')
      assert.deepEqual(context.writes.map(write => write.path), [A, C])
      assert.match(context.files.get(A), /DURING READ/)
      assert.match(context.files.get(C), /HIDDEN DRAFT/)
      assert.deepEqual(context.session.tabs, [C, A])
      assert.equal(context.session.lastFile, A)
    } finally { finishRead(); finishWrite() }
  })
  await scenario('cancelled-quit-ignores-late-target-and-reenables-navigation', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    let finishRead
    context.pauseRead = { path: B, gate: new Promise(resolve => { finishRead = resolve }) }
    try {
      const switching = open(window, B)
      await until(() => context.reads.includes(B))
      const queued = open(window, C)
      await type(window, ' STILL HERE')
      context.failWrites = true
      app.quit()
      await until(() => context.dialogs.length === 1, 'save decision while B is unavailable')
      assert.equal(await switching, false)
      assert.equal(await queued, false)
      assert.equal(context.reads.includes(C), false)
      await idle(window)
      context.failWrites = false
      await type(window, ' AFTER CANCEL')
      finishRead()
      await run(window, 'window.mdr.readFile(' + JSON.stringify(B) + ')')
      const state = await snapshot(window)
      assert.equal(state.currentFile, A)
      assert.deepEqual(state.paths, [A])
      assert.equal(state.dirty, true)
      assert.match(state.content, /STILL HERE AFTER CANCEL/)
      assert.equal(await open(window, B, true), true)
      assert.match(context.files.get(A), /STILL HERE AFTER CANCEL/)
      assert.equal((await snapshot(window)).currentFile, B)
      window.close()
      await until(() => window.isDestroyed())
    } finally { finishRead() }
  })
  await scenario('close-interrupts-watcher-read-but-honors-conflict-choice', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    let finishRead
    const before = context.reads.length
    context.pauseRead = { path: A, gate: new Promise(resolve => { finishRead = resolve }) }
    try {
      context.files.set(A, 'OTHER EDITOR')
      window.webContents.send('doc-regression:fs', { path: A, event: 'change' })
      await until(() => context.reads.length > before)
      await type(window, ' LOCAL DRAFT')
      window.close()
      await clickConflict(window, '稍后处理')
      await idle(window)
      assert.equal(window.isDestroyed(), false)
      assert.equal(context.files.get(A), 'OTHER EDITOR')
      await type(window, ' AFTER CANCEL')
      window.close()
      await clickConflict(window, '将草稿保存到原文件')
      await until(() => window.isDestroyed())
      assert.match(context.files.get(A), /LOCAL DRAFT AFTER CANCEL/)
    } finally { finishRead() }
  })
  await scenario('close-interrupts-existence-check-and-protects-the-inactive-draft', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true)
    await run(window, `(() => {
      const tab = window.__docRegression.tabs.get(0)
      tab.dirty = true; tab.editorJSON.doc += ' HIDDEN DRAFT'
    })()`)
    const original = context.files.get(A)
    context.files.delete(A)
    let finishCheck
    context.pauseExists = { gate: new Promise(resolve => { finishCheck = resolve }) }
    try {
      const switching = open(window, A)
      await until(() => context.pauseExists.requested === A)
      window.close()
      await clickConflict(window, '稍后处理')
      await idle(window)
      assert.equal(await switching, false)
      assert.deepEqual((await snapshot(window)).paths, [A, B])
      context.files.set(A, original)
      finishCheck()
      await run(window, 'window.mdr.exists(' + JSON.stringify(A) + ')')
      assert.equal(context.dialogs.length, 0)
      assert.equal((await snapshot(window)).currentFile, B)
      window.close()
      await until(() => window.isDestroyed())
      assert.match(context.files.get(A), /HIDDEN DRAFT/)
    } finally { finishCheck() }
  })
  await scenario('deleted-document-cannot-accept-input-while-opening-neighbor', { libraryRoot: ROOT, tabs: [A, B], activeIndex: 0 }, async (window, context) => {
    let finishRead
    context.pauseRead = { path: B, gate: new Promise(resolve => { finishRead = resolve }) }
    try {
      context.files.delete(A)
      window.webContents.send('doc-regression:fs', { path: A, event: 'unlink' })
      await until(() => context.reads.includes(B))
      await type(window, ' NO DOCUMENT')
      const state = await snapshot(window)
      assert.equal(state.editorPath, null)
      assert.equal(state.content, '')
      assert.equal(state.dirty, false)
      window.close()
      await until(() => window.isDestroyed())
      assert.deepEqual(context.session.tabs, [B])
      assert.equal(context.session.lastFile, null)
      assert.equal(context.attempts.length, 0)
      assert.equal(context.files.has(A), false)
    } finally { finishRead() }
  })
  await scenario('cancel-conflict-reread-without-cancelling-a-copy-write', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' LOCAL DRAFT')
    context.files.set(A, 'EXTERNAL')
    context.copyTarget = ROOT + '/A-rescue.md'
    let finishRead, finishWrite
    context.pauseRead = { path: A, gate: new Promise(resolve => { finishRead = resolve }) }
    try {
      window.close()
      await clickConflict(window, '重新对比')
      await clickConflict(window, '取消读取')
      await until(() => run(window, '!!document.querySelector("dialog[open] .tool-status.error")'))
      assert.match(await run(window, 'document.querySelector("dialog[open] .tool-diff").textContent'), /EXTERNAL/)
      context.pauseWrite = new Promise(resolve => { finishWrite = resolve })
      await clickConflict(window, '另存草稿副本…')
      await until(() => context.attempts.some(attempt => attempt.path === context.copyTarget))
      assert.equal(await run(window, '!!document.querySelector("dialog[open] button:enabled")'), false)
      assert.equal(context.files.has(context.copyTarget), false)
      finishWrite()
      await clickConflict(window, '取消读取')
      assert.match(context.files.get(context.copyTarget), /LOCAL DRAFT/)
      await clickConflict(window, '稍后处理')
      await idle(window)
      await type(window, ' AFTER CANCEL')
      finishRead()
      await run(window, 'window.mdr.readFile(' + JSON.stringify(A) + ')')
      const draft = await snapshot(window)
      assert.equal(draft.dirty, true)
      assert.match(draft.content, /LOCAL DRAFT AFTER CANCEL/)
      assert.equal(context.files.get(A), 'EXTERNAL')
      window.close()
      await clickConflict(window, '将草稿保存到原文件')
      await until(() => window.isDestroyed())
      assert.match(context.files.get(A), /LOCAL DRAFT AFTER CANCEL/)
    } finally { finishRead(); finishWrite?.() }
  })
  await scenario('native-close-can-explicitly-discard-after-save-failure', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' DISCARD'); context.failWrites = true; context.choice = 'discard'
    window.close()
    await until(() => window.isDestroyed())
    assert.equal(context.dialogs.length, 1)
    assert.doesNotMatch(context.files.get(A), /DISCARD/)
  })
  await scenario('native-close-recovery-saves-markdown-copy', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' RESCUED'); context.failWrites = true; context.choice = 'copy'
    window.close()
    await until(() => context.dialogs.length === 1); await idle(window)
    assert.equal((await snapshot(window)).dirty, true)
    context.copyTarget = '/another-disk/A-copy.md'
    window.close()
    await until(() => window.isDestroyed())
    assert.match(context.files.get(context.copyTarget), /RESCUED/)
    assert.doesNotMatch(context.files.get(A), /RESCUED/)
  })
  await scenario('discard-on-tab-close-only-affects-selected-buffer', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true); await type(window, ' DISCARD B')
    context.failWrites = true; context.choice = 'discard'
    await run(window, 'window.__docRegression.closeTabUi(1)'); await idle(window)
    assert.deepEqual((await snapshot(window)).paths, [A]); assert.equal((await snapshot(window)).editorPath, A)
    assert.equal(context.attempts.length, 1); assert.doesNotMatch(context.files.get(B), /DISCARD B/)
  })
  await scenario('native-reload-retries-with-current-buffer', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' KEEP THROUGH RELOAD')
    context.failWrites = true
    reloadDocumentWindow(window)
    await until(() => context.dialogs.length === 1); await idle(window)
    assert.equal((await snapshot(window)).dirty, true)
    context.choice = 'retry'
    const ready = new Promise(resolve => ipcMain.once('doc-regression:ready', resolve))
    reloadDocumentWindow(window)
    await ready
    assert.match((await snapshot(window)).content, /KEEP THROUGH RELOAD/)
    assert.equal((await snapshot(window)).dirty, false)
  })
  await scenario('home-keeps-tabs-and-last-editor-state', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true); await type(window, ' HOME DRAFT')
    await run(window, 'document.getElementById("btn-home").click()'); await idle(window)
    const state = await snapshot(window)
    assert.equal(state.currentFile, null); assert.deepEqual(state.paths, [A, B])
    assert.equal(context.session.showHome, true); assert.deepEqual(context.session.tabs, [A,B])
    assert.match(context.files.get(B), /HOME DRAFT/)
    const tabVisible = await run(window, `(() => { const tab=document.querySelectorAll('.doc-tab')[1]; const rect=tab.getBoundingClientRect();return tab.contains(document.elementFromPoint(rect.x+5,rect.y+5)) })()`)
    assert.equal(tabVisible, true)
    await run(window, "document.querySelectorAll('.doc-tab')[1].click()"); await idle(window)
    assert.equal((await snapshot(window)).currentFile,B); assert.equal((await snapshot(window)).undoDepth,1)
  })
  await scenario('tab-order-preserves-document-and-history', {libraryRoot:ROOT, tabs:[A,B,C], activeIndex:1, lastFile:B}, async (window, context) => {
    const drag = (from, over, fraction, drop) => run(window, `(() => {
      const bar = document.getElementById('tabbar'), source = bar.children[${from}], target = bar.children[${over}]
      const rect = target.getBoundingClientRect(), dataTransfer = new DataTransfer()
      const fire = (el,type) => el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer,
        clientX:rect.x+rect.width*${fraction},clientY:rect.y+10}))
      fire(source,'dragstart')
      fire(target,'dragover')
      const mark = bar.querySelector('[data-drop]')
      const placement = [Array.from(bar.children).indexOf(mark),mark?.dataset.drop]
      if (${drop}) fire(target,'drop')
      fire(source,'dragend')
      return {placement,clean:!bar.querySelector('[data-drop],.dragging')}
    })()`)
    await type(window,' KEEP ORDER')
    const reads = context.reads.length
    assert.deepEqual(await drag(1,0,0.2,false),{placement:[0,'before'],clean:true})
    assert.deepEqual((await snapshot(window)).paths,[A,B,C])
    assert.deepEqual(await drag(1,2,0.8,true),{placement:[2,'after'],clean:true})
    await idle(window)
    const state = await snapshot(window)
    assert.deepEqual(state.paths,[A,C,B])
    assert.deepEqual(context.session.tabs,state.paths)
    assert.equal(context.session.activeIndex,2)
    assert.equal(state.currentFile,B)
    assert.equal(context.reads.length,reads)
    assert.equal(state.undoDepth,1)
    assert.match(state.content,/KEEP ORDER/)
    await drag(1,0,0.2,true)
    await idle(window)
    assert.deepEqual(context.session.tabs,[C,A,B])
    assert.equal((await snapshot(window)).activePath,B)
  })
  await scenario('tab-focus-stays-on-the-document-during-edits-and-navigation', {libraryRoot:ROOT, tabs:[A,B,C], activeIndex:0, lastFile:A}, async (window, context) => {
    const key = (key,shiftKey=false) => run(window,`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},shiftKey:${shiftKey},bubbles:true,cancelable:true}))`)
    const focused = () => run(window,"Array.from(document.querySelectorAll('.doc-tab')).indexOf(document.activeElement)")
    const width = await run(window,`(() => {
      const tab=document.querySelector('.doc-tab')
      tab.focus()
      const width=tab.getBoundingClientRect().width
      window.__docRegression.editor.onDirtyChange(true)
      return [tab===document.activeElement,width,document.querySelector('.doc-tab').getBoundingClientRect().width]
    })()`)
    assert.equal(width[0],true)
    assert.equal(width[1],width[2])
    await run(window,'window.__docRegression.editor.onDirtyChange(false)')
    await key('ArrowRight')
    assert.equal(await focused(),1)
    assert.equal((await snapshot(window)).currentFile,A)
    await key('ArrowRight',true)
    await idle(window)
    assert.deepEqual(context.session.tabs,[A,C,B])
    assert.equal(await focused(),2)
    await key('Enter'); await idle(window)
    assert.equal((await snapshot(window)).activePath,B)
    assert.equal(await focused(),2)
    await key('Delete'); await idle(window)
    assert.deepEqual(context.session.tabs,[A,C])
    assert.equal(await focused(),1)
  })
  await scenario('restore-home-with-open-tabs', {libraryRoot:ROOT, lastFile:null, tabs:[A,B], activeIndex:1, showHome:true}, async window => {
    const state = await snapshot(window)
    assert.deepEqual(state.paths,[A,B]); assert.equal(state.currentFile,null); assert.equal(state.libraryEmpty,true)
  })
  await scenario('quick-switch-empty-query-cannot-reopen-old-result', {libraryRoot:ROOT,lastFile:A}, async (window, context) => {
    const enterQuery = value => run(window, `(() => {const i=document.querySelector('.palette-input'); i.value=${JSON.stringify(value)}; i.dispatchEvent(new Event('input'))})()`)
    const waitForPalette = (condition, description) => until(() => run(window, condition), description, 5000)
    const waitForName = name => waitForPalette(
      `document.querySelector('.pal-row.active .pal-name')?.textContent === ${JSON.stringify(name)}`,
      'the selected file ' + name,
    )
    window.webContents.send('doc-regression:menu','quick-switch')
    await waitForPalette("!!document.querySelector('.palette-input')", 'the quick switcher to open')
    await enterQuery('B.md')
    await waitForName('B.md')
    await enterQuery('doesnotexist')
    await waitForPalette("document.querySelector('.palette-empty')?.textContent === '没有匹配的文件'", 'the no-match message')
    await run(window, `document.querySelector('.palette-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`)
    await idle(window); assert.equal((await snapshot(window)).currentFile,A)
    assert.equal(await run(window,"!!document.querySelector('.palette-overlay')"),true)
    let release
    context.pauseFileList = new Promise(resolve => { release = resolve })
    await enterQuery('B.md')
    await until(() => context.pauseFileList === null, 'the deferred B.md request to start', 5000)
    await enterQuery('A.md')
    await waitForName('A.md')
    release()
    await until(() => context.deferredFileListReturned, 'the deferred B.md response', 5000)
    // Round-trip through the same IPC handler after the stale response was sent.
    await run(window, 'window.mdr.listFiles().then(() => undefined)')
    assert.equal(await run(window, "document.querySelector('.pal-name').textContent"), 'A.md')
  })
  await scenario('restore-actual-active-document', { libraryRoot: ROOT, lastFile: B, tabs: [A, B], activeIndex: 1 }, async (window, context) => {
    const state = await snapshot(window)
    assert.equal(state.editorPath, B); assert.equal(state.currentFile, B); assert.equal(state.activePath, B)
    assert.equal(state.content, context.files.get(B)); assert.equal(state.empty, false)
    assert.deepEqual(context.reads, [B])
  })
  await scenario('close-active-saves-the-surviving-document', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true)
    await run(window, 'window.__docRegression.closeTabUi(1)')
    await idle(window)
    const state = await snapshot(window)
    assert.equal(state.editorPath, A); assert.equal(state.currentFile, A); assert.equal(state.activePath, A)
    assert.equal(state.content, context.files.get(A))
    await type(window, ' AFTER CLOSE'); await run(window, 'window.__docRegression.saveAllDocuments()')
    assert.equal(context.writes.at(-1).path, A); assert.equal(context.files.get(B), '# B document\nB ORIGINAL')
  })
  await scenario('close-background-preserves-active-identity', { libraryRoot: ROOT, lastFile: A }, async window => {
    await open(window, B, true); await open(window, C, true)
    await run(window, 'window.__docRegression.closeTabUi(0)'); await idle(window)
    const state = await snapshot(window)
    assert.deepEqual(state.paths, [B, C]); assert.equal(state.activeIndex, 1); assert.equal(state.editorPath, C)
  })
  await scenario('close-active-with-vanished-neighbor-clears-document', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true); context.files.delete(A)
    await run(window, 'window.__docRegression.closeTabUi(1)'); await idle(window)
    const state = await snapshot(window)
    assert.deepEqual(state.paths, []); assert.equal(state.editorPath, null); assert.equal(state.currentFile, null)
    assert.equal(state.empty, false); assert.equal(state.libraryEmpty, true); assert.equal(context.files.has(A), false)
  })
  await scenario('close-active-pauses-input-during-neighbor-read', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true)
    let release
    context.pauseRead = { path: A, gate: new Promise(resolve => { release = resolve }) }
    const readCount = context.reads.length
    const closing = run(window, 'window.__docRegression.closeTabUi(1)')
    await until(() => context.reads.length > readCount)
    await type(window, ' SHOULD NOT EDIT CLOSED B')
    release(); await closing; await idle(window)
    assert.equal((await snapshot(window)).editorPath, A)
    assert.equal(context.files.get(B), '# B document\nB ORIGINAL')
    assert.equal(context.attempts.some(write => write.path === B), false)
  })
  await scenario('rename-inactive-migrates-cached-path', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true)
    const renamed = ROOT + '/A-renamed.md'
    await run(window, 'window.__docRegression.tree.applyRename(' + JSON.stringify(A) + ', "A-renamed.md")')
    await idle(window)
    assert.deepEqual((await snapshot(window)).paths, [renamed, B])
    await open(window, renamed); await type(window, ' AFTER RENAME'); await run(window, 'window.__docRegression.saveAllDocuments()')
    assert.equal(context.files.has(A), false); assert.equal(context.writes.at(-1).path, renamed)
  })
  await scenario('active-dirty-rename-does-not-recreate-old-path', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' UNSAVED RENAME')
    let release
    context.pauseRename = new Promise(resolve => { release = resolve })
    const operation = run(window, 'window.__docRegression.tree.applyRename(' + JSON.stringify(A) + ', "A-renamed.md")')
    await until(() => context.renameAttempts === 1)
    await type(window, ' SHOULD BE PAUSED')
    release(); await operation; await idle(window)
    const renamed = ROOT + '/A-renamed.md', state = await snapshot(window)
    assert.equal(state.editorPath, renamed); assert.equal(state.activePath, renamed)
    assert.match(context.files.get(renamed), /UNSAVED RENAME/); assert.doesNotMatch(state.content, /SHOULD BE PAUSED/)
    await type(window, ' AFTER MOVE'); await run(window, 'window.__docRegression.saveAllDocuments()')
    assert.equal(context.files.has(A), false); assert.match(context.files.get(renamed), /AFTER MOVE/)
  })
  await scenario('delete-inactive-and-dirty-active-does-not-resurrect', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true)
    await run(window, 'window.__docRegression.tree.applyDelete({path:' + JSON.stringify(A) + ',name:"A.md",type:"file"})')
    await type(window, ' UNSAVED DELETED')
    await run(window, 'window.__docRegression.tree.applyDelete({path:' + JSON.stringify(B) + ',name:"B.md",type:"file"})')
    await idle(window); await delay(window, 50)
    const state = await snapshot(window)
    assert.deepEqual(state.paths, []); assert.equal(state.editorPath, null); assert.equal(state.currentFile, null)
    assert.equal(state.empty, false); assert.equal(state.libraryEmpty, true); assert.equal(context.files.has(A), false); assert.equal(context.files.has(B), false)
    assert.equal(context.trashAttempts, 2)
  })
  await scenario('batched-inactive-external-change-survives-next-save', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true)
    context.files.set(A, '# External replacement\nEXTERNAL EDIT SHOULD SURVIVE')
    window.webContents.send('doc-regression:fs', { path: A, event: 'change' })
    window.webContents.send('doc-regression:fs', { path: C, event: 'change' })
    await delay(window); await idle(window); await open(window, A)
    assert.match((await snapshot(window)).content, /EXTERNAL EDIT SHOULD SURVIVE/)
    await type(window, ' NEXT EDIT'); await run(window, 'window.__docRegression.saveAllDocuments()')
    assert.match(context.files.get(A), /EXTERNAL EDIT SHOULD SURVIVE/)
  })
  await scenario('missing-cached-file-is-validated-without-watch', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await open(window, B, true); context.files.delete(A)
    assert.equal(await open(window, A), false)
    const state = await snapshot(window)
    assert.deepEqual(state.paths, [B]); assert.equal(state.editorPath, B); assert.equal(context.files.has(A), false)
  })
  await scenario('slow-save-feedback-follows-the-latest-write', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    const status = () => run(window, "document.querySelector('#save-state').textContent")
    const width = () => run(window, "document.querySelector('#save-state').offsetWidth")
    const savedWidth = await width()
    await type(window, ' FIRST')
    assert.match(await status(), /未保存/)
    assert.equal(await width(), savedWidth)
    let release
    context.pauseWrite = new Promise(resolve => { release = resolve })
    const save = run(window, 'window.__docRegression.editor.saveNow()')
    await until(async () => await status() === '保存中…', 'slow write feedback', 3000)
    assert.equal(await width(), savedWidth)
    await type(window, ' FINAL')
    let final
    context.pauseWrite = new Promise(resolve => { final = resolve })
    release()
    await until(() => context.attempts.length === 2)
    assert.equal(await status(), '保存中…', 'first write must not announce the later edit as saved')
    final(); await save
    assert.equal(await status(), '已保存')
    assert.match(context.files.get(A), /FIRST FINAL/)
  })
  await scenario('save-failure-blocks-switch-close-library-and-mutation', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' UNSAVED CONTENT'); context.failWrites = true
    assert.equal(await open(window, B, true), false)
    await run(window, 'window.__docRegression.closeTabUi(0)')
    await run(window, 'window.__docRegression.closeLibrary()')
    await run(window, 'window.__docRegression.tree.applyRename(' + JSON.stringify(A) + ', "blocked.md")')
    await run(window, 'window.__docRegression.tree.applyDelete({path:' + JSON.stringify(A) + ',name:"A.md",type:"file"})')
    let state = await snapshot(window)
    assert.equal(state.editorPath, A); assert.equal(state.dirty, true); assert.deepEqual(state.paths, [A])
    assert.equal(context.closedLibrary, 0); assert.equal(context.renameAttempts, 0); assert.equal(context.trashAttempts, 0)
    context.failWrites = false
    await run(window, 'window.__docRegression.closeLibrary()'); await idle(window)
    state = await snapshot(window)
    assert.match(context.files.get(A), /UNSAVED CONTENT/); assert.deepEqual(state.paths, [])
    assert.equal(state.editorPath, null); assert.equal(state.libraryRoot, null); assert.equal(state.preview, '')
    assert.deepEqual(context.session.tabs, [])
  })
  await scenario('typing-during-inflight-save-is-flushed-before-switch', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await type(window, ' FIRST INPUT')
    let release
    context.pauseWrite = new Promise(resolve => { release = resolve })
    const switching = open(window, B, true)
    await until(() => context.attempts.length > 0)
    await type(window, ' LATER INPUT'); release(); await switching
    assert.match(context.files.get(A), /FIRST INPUT/); assert.match(context.files.get(A), /LATER INPUT/)
    assert.equal((await snapshot(window)).editorPath, B)
  })
  await scenario('typing-during-target-read-is-flushed-before-switch', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    let release
    context.pauseRead = { path: B, gate: new Promise(resolve => { release = resolve }) }
    const switching = open(window, B, true)
    await until(() => context.reads.includes(B))
    await type(window, ' INPUT DURING READ'); release(); await switching
    assert.match(context.files.get(A), /INPUT DURING READ/)
    await open(window, A)
    assert.match((await snapshot(window)).content, /INPUT DURING READ/)
  })
  const metadata = '---\r\ntitle: 纸上\r\ntags: [reading]\r\n---\r\n# Visible body\r\n'
  await scenario('yaml-fold-is-reversible-and-scoped-to-the-tab', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    const fold = () => run(window, 'document.querySelector(\'.cm-foldGutter span[title="折叠"]\').click()')
    const folded = () => run(window, '!!document.querySelector(".cm-frontmatter .cm-foldPlaceholder")')
    const visible = () => run(window, 'document.querySelector(".cm-content").textContent')
    const properties = () => run(window, '[...document.querySelectorAll(".cm-md-properties")].map(el=>el.textContent)')
    assert.deepEqual(await properties(), ['---', 'title: 纸上', 'tags: [reading]', '---'])
    assert.ok(await run(window, `(() => {
      const row = document.querySelectorAll('.cm-md-properties')[1]
      const title = row.firstElementChild ?? row
      const body = document.querySelector('.cm-md-heading:not(.cm-md-mark, .cm-md-properties *)')
      return getComputedStyle(title).fontWeight === '400' && getComputedStyle(title).color !== getComputedStyle(body).color
    })()`))
    await fold()
    assert.equal(await folded(), true)
    assert.doesNotMatch(await visible(), /title: 纸上/)
    assert.match(await visible(), /Visible body/)
    const state = await snapshot(window)
    assert.equal(state.content, metadata)
    assert.equal(state.dirty, false)
    assert.equal(state.undoDepth, 0)
    assert.deepEqual(context.writes, [])
    await run(window, 'window.__docRegression.editor.view.dispatch({selection:{anchor:window.__docRegression.editor.view.state.doc.length}})')
    await type(window, '正文')
    await open(window, B, true)
    assert.equal(await folded(), false)
    assert.equal(context.files.get(A), metadata + '正文')
    await open(window, A)
    assert.equal(await folded(), true)
    assert.equal(await run(window, 'window.__docRegression.undo()'), true)
    assert.equal((await snapshot(window)).content, metadata)
    await run(window, 'document.querySelector(".cm-frontmatter .cm-foldPlaceholder").click()')
    assert.match(await visible(), /title: 纸上/)
    await fold()
    await run(window, 'window.__docRegression.editor.scrollToLine(2)')
    assert.equal(await folded(), false)
    assert.match(await visible(), /title: 纸上/)
    await fold()
    const ready = new Promise(resolve => ipcMain.once('doc-regression:ready', resolve))
    reloadDocumentWindow(window)
    await ready
    assert.equal(await folded(), false)
    assert.equal((await snapshot(window)).content, metadata)
    assert.equal(context.files.get(A), metadata)
    await run(window, 'window.__docRegression.editor.view.dispatch({changes:{from:4,insert:"["}})')
    assert.deepEqual(await properties(), [], 'invalid metadata must remain fully visible for repair')
    assert.equal(await run(window, 'window.__docRegression.undo()'), true)
    assert.equal((await properties()).length, 4)
  }, [[A, metadata]])
  const sample = '# 墨页\n\n> **清晨** [[B#Destination|小径]]\n\n`[[C]]`\n\n~~~js\nconst text = "[[D]]"\n~~~'
  await scenario('markdown-ink-follows-paper-without-changing-code-or-history', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await until(() => run(window, '[...document.querySelectorAll(".cm-line span")].some(el=>el.textContent==="const")'), 'embedded JS highlighting')
    for (const theme of ['light', 'inkstone']) {
      await run(window, `document.dispatchEvent(new CustomEvent("mdr-test-theme", {detail:{theme:"${theme}"}}))`)
      assert.equal((await snapshot(window)).editorDark, theme === 'inkstone')
      await run(window, 'window.__docRegression.editor.view.dispatch({selection:{anchor:0,head:1}})')
      const ink = await run(window, `(() => {
        const marks = [...document.querySelectorAll('.cm-md-mark')]
        const keyword = [...document.querySelectorAll('.cm-line span')].find(el => el.textContent === 'const')
        const style = el => getComputedStyle(el)
        return {
          marks: marks.map(el => el.textContent),
          distinct: style(marks[1]).color !== style(document.querySelector('.cm-content')).color,
          selected: style(marks[0]).color !== style(marks[1]).color,
          code: style(keyword).color !== style(document.querySelector('.cm-content')).color,
        }
      })()`)
      assert.deepEqual(ink.marks.filter(text => /[#>*\[\]]/.test(text)), ['#','>','**','**','[[',']]'])
      assert.ok(ink.distinct && ink.selected && ink.code)
    }
    assert.equal((await snapshot(window)).content, sample)
    assert.equal((await snapshot(window)).undoDepth, 0)
    assert.deepEqual(context.writes, [])
  }, [[A, sample]])
  await scenario('tool-write-keeps-valid-ink-and-selection-through-undo', { libraryRoot: ROOT, lastFile: A }, async window => {
    const selection = () => run(window, 'window.__docRegression.editor.sourceSelection()')
    await run(window, 'window.__docRegression.editor.view.dispatch({selection:{anchor:4,head:2}})')
    await run(window, 'window.__docRegression.editor.replaceContent("# 墨页 新写入")')
    assert.equal((await snapshot(window)).content, '# 墨页 新写入')
    assert.deepEqual(await selection(), { from: 2, to: 4 })
    assert.equal(await run(window, 'window.__docRegression.undo()'), true)
    assert.equal((await snapshot(window)).content, sample)
    assert.deepEqual(await selection(), { from: 2, to: 4 })
    await run(window, 'window.__docRegression.editor.replaceContent("")')
    assert.deepEqual(await selection(), { from: 0, to: 0 })
    assert.equal(await run(window, 'document.querySelectorAll(".cm-selected-ink").length'), 0)
  }, [[A, sample]])
  const multiple = '# 墨页\r\n😀\r\n尾声'
  await scenario('tool-write-maps-multiple-selections-with-crlf-and-emoji', { libraryRoot: ROOT, lastFile: A }, async window => {
    await run(window, `(() => {
      const view = window.__docRegression.editor.view
      const Selection = view.state.selection.constructor
      view.dispatch({selection:Selection.create([Selection.range(4,2), Selection.range(5,7), Selection.range(8,10)], 1)})
    })()`)
    const ranges = () => run(window, 'window.__docRegression.editor.view.state.selection.ranges.map(r => [r.anchor, r.head])')
    // Both emoji share a trailing UTF-16 code unit. No cursor may split the replacement.
    const replacement = multiple.replace('😀', '新\u{1fa00}')
    await run(window, 'window.__docRegression.editor.replaceContent(' + JSON.stringify(replacement) + ')')
    assert.equal((await snapshot(window)).content, replacement)
    assert.deepEqual(await ranges(), [[4,2], [8,8], [9,11]])
    assert.deepEqual(await run(window, 'window.__docRegression.editor.sourceSelection()'), { from: 9, to: 9 })
    assert.equal(await run(window, 'window.__docRegression.undo()'), true)
    assert.equal((await snapshot(window)).content, multiple)
    assert.deepEqual(await ranges(), [[4,2], [5,7], [8,10]])
  }, [[A, multiple]])
  await scenario('undo-and-dark-theme-survive-document-roundtrip', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    await run(window, 'document.dispatchEvent(new CustomEvent("mdr-test-theme", {detail:{theme:"dark"}}))')
    await type(window, ' UNDO MARK'); await open(window, B, true); await open(window, A)
    const state = await snapshot(window)
    assert.equal(state.undoDepth, 1); assert.equal(state.editorDark, true)
    assert.equal(await run(window, 'window.__docRegression.undo()'), true)
    await run(window, 'window.__docRegression.saveAllDocuments()')
    assert.doesNotMatch(context.files.get(A), /UNDO MARK/)
  })
  await scenario('cross-document-wikilink-anchor-resolves-after-load', { libraryRoot: ROOT, lastFile: A }, async window => {
    await delay(window, 50)
    assert.equal(await run(window, '!!document.querySelector("a[data-wikilink]")'), true)
    await run(window, 'document.querySelector("a[data-wikilink]").click()'); await idle(window)
    const state = await snapshot(window)
    assert.equal(state.editorPath, B); assert.equal(state.jumpLine, 3)
  }, [[A, '# Source\n[[B#Destination]]'], [B, 'Before heading\n\n## Destination\n\nTarget body']])
  await scenario('twelve-tab-replacement-and-dirty-limit-protection', { libraryRoot: ROOT, lastFile: A }, async (window, context) => {
    const paths = Array.from({ length: 13 }, (_, index) => ROOT + '/F' + index + '.md')
    paths[0] = ROOT + '/a-long-documentation-note.md'
    paths.forEach(path => context.files.set(path, '# ' + path))
    await open(window, paths[0])
    assert.ok(await run(window, 'document.querySelector(".doc-tab.active .tab-name").clientWidth > 140'))
    for (const path of paths.slice(1, 12)) await open(window, path, true)
    assert.ok(await run(window, `(() => {
      const bar = document.querySelector('#tabbar').getBoundingClientRect()
      const tab = document.querySelector('.doc-tab.active').getBoundingClientRect()
      const close = document.querySelector('.doc-tab.active .tab-close').getBoundingClientRect()
      return tab.left >= bar.left - 1 && tab.right <= bar.right + 1 && close.width > 0 && close.right <= tab.right
    })()`))
    await open(window, paths[5]); await open(window, paths[12])
    let state = await snapshot(window)
    assert.equal(state.paths.length, 12); assert.equal(state.paths.includes(paths[5]), false)
    assert.equal(state.paths.includes(paths[0]), true); assert.equal(state.paths.includes(paths[6]), true)
    await run(window, 'for (const item of window.__docRegression.tabs.all()) if (item.path !== window.__docRegression.editor.currentPath) item.dirty = true')
    const overflow = ROOT + '/Overflow.md'; context.files.set(overflow, '# Overflow')
    assert.equal(await open(window, overflow, true), false)
    state = await snapshot(window)
    assert.equal(state.paths.length, 12); assert.equal(state.editorPath, paths[12]); assert.equal(state.paths.includes(overflow), false)
  })
  clearTimeout(deadline)
  console.log('DOC_SESSION_UI PASS ' + JSON.stringify({ checks: checks.length, names: checks }))
  app.exit(0)
}).catch(error => { console.error('DOC_SESSION_UI FAIL', error); app.exit(1) })
