const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const http = require('node:http')
const path = require('node:path')
const { app, BrowserWindow, ipcMain } = require('electron')

module.exports = async function checkExports({ run, until, click, close, edit, save, cfg, file, temporary, svg, check }) {
  let mode = 'success', acknowledge
  const service = http.createServer((_request, response) => {
    if (mode === 'failure') { response.writeHead(503).end(); return }
    const finish = () => response.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(svg)
    if (mode === 'held') acknowledge(finish)
    else finish()
  })
  const holdDiagram = () => {
    mode = 'held'
    return new Promise(resolve => { acknowledge = resolve })
  }
  ipcMain.removeHandler('shell:reveal')
  ipcMain.handle('shell:reveal', () => {})
  const exportFile = (kind, target) => run(`__features.exportTo(${JSON.stringify(kind)}, ${JSON.stringify(target)})`)
  const target = name => path.join(temporary, name)
  const source = label => '\n\n```plantuml\n@startuml\nAlice -> Bob: ' + label + '\n@enduml\n```\n'
  const hasErrorDialog = "document.querySelector('dialog[open] h2')?.textContent === '导出图表'"
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve))
  try {
    await save(cfg({ plantumlUrl: 'http://127.0.0.1:' + service.address().port }))
    const snippet = '  const msg = "<中文 & text>";  \n\tconsole.log(msg)\n\n'
    const sample = '~~~js extra\n' + snippet + '~~~\n\n'
    const inspectCode = doc => ({
      source: doc.querySelector('pre > code.language-js')?.textContent,
      tools: doc.querySelectorAll('.ink-code-block, .ink-code-tools').length,
    })
    const cleanCode = { source: snippet, tools: 0 }
    await edit(sample)
    const copy = 'document.querySelector("#preview .ink-code-tools > button")'
    assert.equal(await run(copy + '.getAttribute("aria-label")'), '复制 js 代码')
    assert.ok(await run('!!document.querySelector("#preview pre > code.language-js[data-source-line] .hljs-keyword")'))
    await run(`Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText:async text=>{window.__copied=text}}}); ${copy}.focus()`)
    try {
      await until(`document.activeElement===${copy} && getComputedStyle(${copy}.parentElement).opacity==="1"`)
      await run(copy + '.click()')
      await until('document.querySelector("#preview .ink-code-tools [role=status]").textContent==="已复制"')
      assert.equal(await run('window.__copied'), snippet)
      assert.equal(await run('document.querySelector("#preview pre").textContent'), snippet)
      const selected = await run(`(() => {
        const selection = getSelection()
        selection.selectAllChildren(document.querySelector('#preview .ink-code-block'))
        const text = selection.toString()
        selection.removeAllRanges()
        return text
      })()`)
      assert.equal(selected.trim(), snippet.trim(), 'Selecting the whole block must not collect labels or feedback')
      const direct = await run(`__features.exportHtml().then(html=>(${inspectCode})(new DOMParser().parseFromString(html,'text/html')))`)
      assert.deepEqual(direct, cleanCode)
      assert.ok(await run('document.activeElement===' + copy))
    } finally {
      await run('delete navigator.clipboard;delete window.__copied')
    }
    check('copy preserves highlighted text and whitespace; selection and direct export exclude controls and feedback')
    const htmlPath = target('long.html'), pdfPath = target('long.pdf')
    const finalLink = 'https://example.invalid/last-export-paragraph'
    const paragraphs = Array.from({ length: 100 }, (_, i) => 'Export paragraph ' + (i + 1))
    const waiting = holdDiagram()
    await edit(sample + paragraphs.join('\n\n') + source('export in progress') + '\n[End of document](' + finalLink + ')')
    const finish = await waiting
    assert.equal(await run('document.querySelectorAll("#preview .ink-code-tools").length'), 1)
    const pending = exportFile('html', htmlPath)
    await until("document.querySelector('#statusbar')?.textContent.includes('正在准备导出')")
    await assert.rejects(fs.access(htmlPath), { code: 'ENOENT' })
    mode = 'success'; finish(); await pending
    const page = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true } })
    try {
      await page.loadFile(htmlPath)
      assert.deepEqual(await page.webContents.executeJavaScript(`(${inspectCode})(document)`), cleanCode)
      const result = await page.webContents.executeJavaScript(`(() => {
        const last = document.querySelector('a[href="${finalLink}"]')
        last.scrollIntoView()
        return { wheelEnabled: ![document.documentElement, document.body].some(el => getComputedStyle(el).overflowY === 'hidden'),
          atEnd: scrollY > innerHeight && last.getBoundingClientRect().bottom <= innerHeight,
          diagrams: document.querySelectorAll('.code-diagram svg').length, placeholders: document.querySelectorAll('.diagram-status').length }
      })()`)
      assert.deepEqual(result, { wheelEnabled: true, atEnd: true, diagrams: 1, placeholders: 0 })
    } finally { page.destroy() }
    // Inspect the actual print window, not a substring of the compressed PDF.
    let printed
    app.once('browser-window-created', (_event, printWindow) => {
      printWindow.webContents.once('did-finish-load', () => {
        printed = printWindow.webContents.executeJavaScript(`(${inspectCode})(document)`)
      })
    })
    await exportFile('pdf', pdfPath)
    assert.deepEqual(await printed, cleanCode)
    assert.equal(await run('document.querySelectorAll("#preview .ink-code-tools").length'), 1)
    const pdf = (await fs.readFile(pdfPath)).toString('latin1')
    assert.ok((pdf.match(/\/Type\s*\/Page\b/g) || []).length > 1, 'long PDF must paginate')
    assert.ok(pdf.includes(finalLink), 'last paragraph link must be printed')
    check('long HTML scrolls to the last paragraph; PDF paginates through its final link; export waits for remote SVG')

    mode = 'failure'; await edit(source('retry on request'))
    const retryPath = target('retry.html')
    const retry = exportFile('html', retryPath)
    await until(hasErrorDialog)
    mode = 'success'; await click('重试渲染'); await retry
    assert.match(await fs.readFile(retryPath, 'utf8'), /<figure class="code-diagram"/)
    await edit('```dot\nthis is invalid\n```')
    const cancelPath = target('cancelled.html')
    const cancel = exportFile('html', cancelPath)
    await until(hasErrorDialog); await close(); await cancel
    await assert.rejects(fs.access(cancelPath), { code: 'ENOENT' })
    const fallbackPath = target('fallback.html')
    const fallback = exportFile('html', fallbackPath)
    await until(hasErrorDialog); await click('以源码导出'); await fallback
    const html = await fs.readFile(fallbackPath, 'utf8')
    assert.match(html, /class="language-dot">this is invalid/)
    assert.doesNotMatch(html, /<p class="diagram-status/)
    check('failed diagrams offer retry, cancel and deliberate source export without transient controls')

    const changedPath = target('changed.html'), secondGate = holdDiagram()
    await edit(source('interrupt on revision change'))
    const release = await secondGate
    const interrupted = exportFile('html', changedPath)
    await until("document.querySelector('#statusbar')?.textContent.includes('正在准备导出')")
    await edit('# New content')
    mode = 'success'; release(); await interrupted
    await assert.rejects(fs.access(changedPath), { code: 'ENOENT' })
    const latest = target('latest.html')
    await run(`__features.editor.view.dispatch({changes:{from:0,to:__features.editor.view.state.doc.length,insert:'# Fresh before debounce'}}); __features.exportTo('html',${JSON.stringify(latest)})`)
    assert.match(await fs.readFile(latest, 'utf8'), /id="fresh-before-debounce"/)
    check('changing the document cancels an in-flight export; immediate export uses edited text before debounce')
  } finally {
    service.closeAllConnections(); service.close()
    await save(cfg())
  }
}
