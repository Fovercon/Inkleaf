const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const { app, BrowserWindow, ipcMain } = require('electron')
const temporary = process.argv[2], root = path.join(temporary, 'library'), file = path.join(root, 'Note.md')
app.setPath('userData', path.join(temporary, 'profile'))
app.on('window-all-closed', () => {})
const { registerIpc, flushSessionWrites } = require(path.join(temporary, 'host.cjs'))
const { registerServiceIpc } = require(path.join(temporary, 'services.cjs'))
let window, checks = 0, server, secondServer, base, mode = 'normal', received = [], requests = 0, imageRequests = 0
const run = code => window.webContents.executeJavaScript(code).catch(error => { throw new Error(error.message + '\nRenderer code: ' + code) })
async function until(code) {
  for (let i = 0; i < 500; i++) { if (await run(code)) return; await new Promise(r => setTimeout(r, 20)) }
  throw Error('Timed out: ' + code + '\n' + await run('document.body.textContent.slice(-3000)'))
}
const click = label => run(`(() => { const button = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent === ${JSON.stringify(label)}); if (!button) throw Error('Missing button ' + ${JSON.stringify(label)}); button.click() })()`)
const close = async () => { await run(`document.querySelector('dialog[open]')?.close()`); await until(`!document.querySelector('dialog.knowledge-dialog')`) }
const command = async id => { await run(`document.dispatchEvent(new CustomEvent('mdr-test-command', { detail: {id: ${JSON.stringify(id)}} }))`); await until(`document.querySelector('dialog[open]') && !document.querySelector('dialog[open]').hasAttribute('aria-busy')`) }
const check = name => { checks++; console.log('PASS ' + name) }
// The local test service can finish streaming before the entrance animation settles.
const settled = selector => until(`document.querySelector('${selector}')?.getAnimations().length === 0`)
const edit = text => run(`__features.documentTools.edit(${JSON.stringify(file)},__features.editor.getContent(),${JSON.stringify(text)})`)
const select = (from, to) => run(`__features.editor.view.dispatch({selection:{anchor:${from},head:${to}}})`)
const cfg = (extra = {}) => ({ plantumlUrl: base, provider: 'compatible', endpoint: base + '/v1', model: 'test-model', ...extra })
const save = input => run(`window.mdr.saveServiceSettings(${JSON.stringify(input)})`)
// Emulate page focus without taking desktop focus.
async function focusTestWindow() {
  const input = window.webContents.debugger
  input.attach('1.3')
  await input.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  await until('document.hasFocus() && !document.hidden')
  return input
}
async function launch() {
  const booted = new Promise(resolve => ipcMain.once('app:renderer-ready', resolve))
  window = new BrowserWindow({ show: false, width: 1600, height: 1000, enableLargerThanScreen: true, webPreferences: { preload: path.join(temporary, 'preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } })
  window.webContents.on('console-message', (_e, level, message) => { if (level >= 2 && !message.includes('Electron Security Warning')) console.log('[renderer]', message) })
  window.webContents.session.protocol.interceptBufferProtocol('https',(_details,callback)=>{imageRequests++;callback({mimeType:'image/png',data:require('node:fs').readFileSync(path.join(process.cwd(),'build/inkleaf-icon.png'))})})
  await window.loadFile(path.join(temporary, 'index.html')); await booted
  await until(`window.ink?.list().filter(p=>p.state==='active').length===5`)
}
app.whenReady().then(async () => {
  await fs.mkdir(path.join(process.cwd(),'verify'),{recursive:true})
  const svg = await fs.readFile(path.join(process.cwd(), 'tests/fixtures/plantuml-sequence.svg'), 'utf8')
  let finishLimited
  const longReply = '这是模拟服务生成的长回答。'.repeat(400) + '回答完毕'
  server = http.createServer(async (req, res) => {
    requests++
    if (mode === 'diagram-error' && req.url.includes('/svg/')) { res.writeHead(503); res.end(); return }
    if (req.url.startsWith('/svg/') && mode === 'diagram-slow') { res.writeHead(200, { 'Content-Type':'image/svg+xml' }); res.write('<svg>'); return }
    if (req.url.startsWith('/svg/') || req.url.startsWith('/plantuml/svg/')) { res.setHeader('Content-Type', 'image/svg+xml'); res.end(svg); return }
    let body = ''; for await (const chunk of req) body += chunk
    received.push({ url: req.url, body: JSON.parse(body || '{}'), key: req.headers.authorization })
    if (mode === 'error') { res.writeHead(401); res.end('secret provider failure'); return }
    if (mode === 'redirect') { res.writeHead(302, { Location: base + '/leak' }); res.end(); return }
    if (mode === 'slow') { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'); return }
    if (req.url === '/api/chat') { res.writeHead(200, { 'Content-Type': 'application/x-ndjson' }); res.write('{"message":{"content":"本地"},"done":false}\n'); res.end('{"message":{"content":"总结"},"done":true}\n'); return }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (mode.startsWith('usage-')) {
      const usage = { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150,
        prompt_cache_hit_tokens: 32, prompt_cache_miss_tokens: 88, completion_tokens_details: { reasoning_tokens: 6 } }
      const chunk = data => res.write('data: ' + JSON.stringify(data) + '\n\n')
      const choices = [{ delta: { content: '带用量的回答' }, finish_reason: 'stop' }]
      chunk({ choices, usage: mode === 'usage-separate' ? null : usage })
      if (mode !== 'usage-final') chunk({ choices: [], usage })
      res.end(mode === 'usage-cut' ? '' : 'data: [DONE]\n\n')
      return
    }
    if (mode === 'limited') {
      res.write('data: {"choices":[{"delta":{"reasoning_content":"private-reasoning"}}]}\n\n')
      finishLimited = content => res.end('data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'length' }] }) + '\n\ndata: [DONE]\n\n')
      return
    }
    if (mode === 'long') {
      const reasoning = { choices: [{ delta: { reasoning_content: 'hidden'.repeat(1200) } }] }
      const answer = { choices: [{ delta: { content: longReply }, finish_reason: 'stop' }] }
      res.end('data: ' + JSON.stringify(reasoning) + '\n\ndata: ' + JSON.stringify(answer) + '\n\ndata: [DONE]\n\n')
      return
    }
    const reply = mode === 'rich' ? '**解释**\n\n公式 $E=mc^2$。\n\n![示意图](https://example.com/figure.png)\n\n![本地](file:///etc/passwd)\n\n<script>window.bad=1</script>' : '解释：你好'
    const bytes = Buffer.from('data: ' + JSON.stringify({choices:[{delta:{content:reply}}]}) + '\n\ndata: [DONE]\n\n')
    res.write(bytes.subarray(0, 56)); setTimeout(() => res.end(bytes.subarray(56)), 20)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); base = `http://127.0.0.1:${server.address().port}`
  await fs.mkdir(root, { recursive: true }); await fs.mkdir(app.getPath('userData'), { recursive: true })
  await fs.writeFile(file, '# Note\nSome selected text.\n')
  await fs.writeFile(path.join(app.getPath('userData'), 'session.json'), JSON.stringify({ libraryRoot: root, lastFile: file }))
  registerIpc(); registerServiceIpc()
  const documentPrompts = [], selectionPrompts = []
  let permitEnd = true, permitReset = true
  const chapterPrompts = [], resetPrompts = []
  let approveDocument = false, approveSelection = false
  ipcMain.removeHandler('dialog:confirm')
  ipcMain.handle('dialog:confirm', (_event, options) => {
    if (options.okLabel === '发送选文') {
      selectionPrompts.push(options)
      return typeof approveSelection === 'function' ? approveSelection() : approveSelection
    }
    if (options.okLabel === '结束对话') {
      assert.match(options.message, /引用.*对话.*草稿/)
      return permitEnd
    }
    if (options.okLabel === '新对话') { resetPrompts.push(options); return permitReset }
    if (options.okLabel === '发送章节') { chapterPrompts.push(options); return true }
    if (options.okLabel !== '发送全文') return true
    documentPrompts.push(options)
    return typeof approveDocument === 'function' ? approveDocument() : approveDocument
  })
  ipcMain.handle('update:getState', () => ({ status: 'idle', currentVersion: 'test' }))
  ipcMain.handle('plugins:list', () => [])
  ipcMain.handle('plugins:catalog', () => ({source:'bundled',entries:require(path.join(process.cwd(),'resources/plugin-catalog.json')).entries.map(({files,hashes,...entry})=>entry)}))
  await launch()
  await run(`document.dispatchEvent(new CustomEvent('mdr-test-command',{detail:{id:'plugins'}}))`)
  await until(`document.querySelector('#pc-count-discover')?.textContent==='7'`)
  await run(`document.querySelector('[data-view="discover"]').click()`)
  for(const id of ['bundled.graphviz','bundled.plantuml','bundled.translation','bundled.ai-chat']) assert.ok(await run(`!!document.querySelector('.pc-card[data-id="${id}"]')`))
  const galleryRequests = requests
  await run(`document.querySelector('.pc-card[data-id="bundled.graphviz"] [data-action="details"]').click();document.querySelector('#pc-tab-examples').click()`)
  await until(`document.querySelector('.pc-example-preview svg')?.textContent.includes('Start')`)
  assert.equal(await run(`!!document.querySelector('#pc-detail [data-cmd]')`), false)
  await run(`document.querySelector('.pc-card[data-id="bundled.plantuml"] [data-action="details"]').click();document.querySelector('#pc-tab-examples').click()`)
  assert.match(await run(`document.querySelector('.pc-example-preview').textContent`), /已配置的 PlantUML/)
  assert.equal(requests, galleryRequests)
  check('Graphviz has a real local gallery preview and no service command; PlantUML gallery stays offline')
  await run(`document.querySelector('.pc-close').click()`)
  check('plugin discovery includes all new built-ins without changing the legacy remote catalog')
  const askWithoutSelection = async () => {
    const reads = await run(`(() => {
      const tools = __features.documentTools, content = tools.content
      let reads = 0
      tools.content = () => { reads++; return content() }
      try { document.getElementById('btn-ai-reader').click() }
      finally { tools.content = content }
      return reads
    })()`)
    assert.equal(reads, 0, 'Opening the empty guide must not read the document')
    assert.ok(await run(`document.activeElement.matches('.model-composer textarea') && !!document.querySelector('.model-chat-guide:not([hidden])') &&
      document.querySelector('#btn-ai-reader').getAttribute('aria-expanded') === 'true' &&
      document.querySelector('.model-scope [aria-pressed=true]').textContent === '不引用' &&
      !document.querySelector('.ai-chat-panel .model-message, .selection-actions') &&
      !document.querySelector('.model-source blockquote').textContent`))
    assert.ok(await run(`['.model-chat-guide h2', '.ai-chat-panel .model-surface-header > strong'].every(selector =>
      getComputedStyle(document.querySelector(selector)).fontFamily === getComputedStyle(document.querySelector('#settings-heading')).fontFamily)`))
    await until(`!document.querySelector('.model-connection').textContent.includes('正在读取')`)
  }
  await askWithoutSelection()
  assert.match(await run(`document.querySelector('.ai-chat-panel .model-connection').textContent`), /尚未配置/)
  assert.equal(await run(`document.querySelector('.model-composer .model-primary')?.textContent`), '连接模型')
  await run(`(() => {
    const button = document.querySelector('.model-composer .model-primary')
    button.focus(); button.click()
  })()`)
  await until(`!!document.querySelector('dialog.model-settings[open]')`)
  await close()
  assert.ok(await run(`document.activeElement.closest('.ai-chat-panel')?.id === 'ai-chat-panel'`))
  await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
  assert.ok(await run(`document.activeElement.id === 'btn-ai-reader' && !document.querySelector('.ai-chat-panel') &&
    document.activeElement.getAttribute('aria-expanded') === 'false'`))
  assert.equal(received.length, 0)
  check('unconfigured reader opens a local guide, links model settings and restores focus on Escape')
  await require('./chat-setup-checks.cjs')({
    run, until, check, click, close, askWithoutSelection, base, received, selectionPrompts, documentPrompts,
    disconnect: () => save(cfg({ endpoint: '', model: '', plantumlUrl: '' })),
    allowFullText(value) { approveDocument = value },
  })
  await run(`__features.getState().collapsed.sidebar=true;__features.getState().collapsed.editor=true;__features.getState().collapsed.outline=true;document.dispatchEvent(new CustomEvent('mdr-test-command',{detail:{id:'toggle-outline'}}));document.dispatchEvent(new CustomEvent('mdr-test-command',{detail:{id:'toggle-outline'}}))`)
  const openReading = async () => {
    await run(`document.dispatchEvent(new CustomEvent('mdr-test-command',{detail:{id:'reading-settings'}}))`)
    await until(`document.querySelector('#reading-settings:popover-open')`)
  }
  const readingClick = selector => run(`document.querySelector('#reading-settings ${selector}').click()`)
  const closeReading = async () => {
    await readingClick('.settings-close')
    await until(`!document.querySelector('#reading-settings:popover-open')`)
  }
  const adjust = (id, value) => run(`(() => {
    const field = document.getElementById('reading-${id}')
    field.valueAsNumber = ${value}
    field.dispatchEvent(new Event('input'))
  })()`)
  const previewStyle = key => run(`getComputedStyle(document.querySelector('#preview')).${key}`)
  await openReading()
  assert.equal(await previewStyle('maxWidth'), '800px')
  assert.ok(await run(`!document.querySelector('dialog[open], #reading-settings select, #reading-settings .reading-sample:not([hidden])')`))
  assert.deepEqual(await run(`[...document.querySelectorAll('#reading-settings [data-width]')].map(b => b.textContent)`), ['窄 680', '适中 800', '宽 1000', '铺满'])
  for (const n of [680, 800, 1000]) {
    await readingClick(`[data-width="${n}"]`)
    assert.equal(await previewStyle('maxWidth'), n + 'px')
    assert.equal(await run(`document.querySelector('#reading-settings button[aria-pressed="true"]').dataset.width`), String(n))
    assert.ok(await run(`document.querySelector('#preview').clientWidth === Math.min(${n}, document.querySelector('#preview-scroll').clientWidth)`))
  }
  await adjust('width', 1200)
  await adjust('padding', 12)
  assert.equal(await previewStyle('maxWidth'), '1200px')
  assert.equal(await previewStyle('paddingLeft'), '12px')
  assert.equal(await run(`!!document.querySelector('#reading-settings [aria-pressed="true"]')`), false)
  await closeReading(); await openReading()
  assert.equal(await run(`document.getElementById('reading-width').value`), '1200')
  assert.equal(await run(`document.getElementById('reading-padding').value`), '12')
  await run(`(() => {const width=document.getElementById('reading-width'); width.stepUp(); width.dispatchEvent(new Event('input'))})()`)
  assert.equal(await previewStyle('maxWidth'), '1220px')
  check('reopening reading layout restores the actual slider position before the next input')
  await readingClick('[data-width=fit]')
  assert.equal(await previewStyle('maxWidth'), 'none')
  assert.ok(await run(`document.getElementById('reading-width').disabled && document.querySelector('[data-width=fit][aria-pressed=true]') !== null`))
  await readingClick('[data-width=fit]')
  assert.equal(await previewStyle('maxWidth'), '1220px')
  assert.equal(await run(`document.getElementById('reading-width').disabled`), false)
  await readingClick('[data-width=fit]')
  check('fill mode disables the width slider and retains the precise width when turned off')
  await readingClick('input[value=serif]')
  await adjust('spacing', 2.2)
  const typography = selector => run(`(() => { const s=getComputedStyle(document.querySelector('${selector}'));return [s.fontFamily,parseFloat(s.lineHeight)/parseFloat(s.fontSize)] })()`)
  const picked = await typography('#preview')
  assert.match(picked[0], /,\s*serif$/)
  assert.ok(Math.abs(picked[1]-2.2)<.001)
  const theme = id => run(`document.dispatchEvent(new CustomEvent('mdr-test-command',{detail:{id:'theme-${id}'}}))`)
  await theme('midnight')
  await closeReading(); const reloaded = new Promise(resolve => ipcMain.once('app:renderer-ready', resolve)); window.reload(); await reloaded; await until(`window.__features?.editor.currentPath===${JSON.stringify(file)} && getComputedStyle(document.querySelector('#preview')).maxWidth==='none'`)
  assert.equal(await run(`getComputedStyle(document.querySelector('#preview')).paddingLeft`), '12px')
  check('reading width, fit, padding apply live and survive reload')
  assert.deepEqual(await typography('#preview'), picked)
  assert.equal(await run('document.body.dataset.theme'), 'midnight')
  assert.equal(await run('__features.editor.dark'), true)
  await edit('<mark>[重点](#section)</mark>\n\n```mermaid\nflowchart LR\nA --> B\n```')
  await until('document.querySelector("#preview .mermaid-block svg")')
  const exported = await run('__features.exportHtml()')
  assert.match(exported, /<body data-theme="midnight" data-style="modern" data-accent="theme" data-texture="off">/)
  assert.match(exported, /--reading-line-height:\s*2\.2/)
  const standalone = new BrowserWindow({show:false,webPreferences:{sandbox:true}})
  try {
    const target = path.join(temporary, 'midnight.html')
    await fs.writeFile(target, exported)
    await standalone.loadFile(target)
    const colors = () => standalone.webContents.executeJavaScript('[document.body,document.querySelector(".mermaid-block")].map(el=>getComputedStyle(el).backgroundColor)')
    const [screen] = await colors()
    assert.equal(screen, await run('getComputedStyle(document.body).backgroundColor'))
    standalone.webContents.debugger.attach('1.3')
    await standalone.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{media:'print'})
    assert.deepEqual(await colors(), ['rgb(255, 255, 255)',screen])
  } finally { standalone.destroy() }
  check('midnight HTML keeps its palette and prints on white paper with a dark backing for Mermaid labels')
  await openReading(); await readingClick('.reading-reset')
  assert.equal(await run('getComputedStyle(document.querySelector("#preview")).maxWidth'), '800px')
  check('800 px by default and after reset, all three width presets and a custom 1200 px width are available')
  assert.ok(Math.abs((await typography('#preview'))[1]-1.9)<.001)
  await closeReading(); await theme('xuan')
  assert.match((await typography('#preview'))[0], /sans-serif$/)
  await run('document.querySelector("#btn-settings").click()')
  const appearance = value => run(`document.querySelector('#app-settings input[value="${value}"]').click()`)
  await appearance('classic')
  await run('document.querySelector("#paper-texture").click()')
  await appearance('ochre')
  await theme('inkstone')
  await until('document.querySelector("#preview .mermaid-block svg")')
  assert.match((await typography('#preview'))[0], /,\s*serif$/)
  const inkstone = await run('__features.exportHtml()')
  assert.match(inkstone, /<body data-theme="inkstone" data-style="classic" data-accent="ochre" data-texture="on">/)
  const book = new BrowserWindow({show:false,webPreferences:{sandbox:true}})
  try {
    const target = path.join(temporary, 'inkstone.html')
    await fs.writeFile(target, inkstone)
    await book.loadFile(target)
    const linkStyle = `(() => {
      const link = getComputedStyle(document.querySelector('#preview mark a'))
      return [link.color, link.textDecorationLine]
    })()`
    const markedLink = await book.webContents.executeJavaScript(linkStyle)
    assert.deepEqual(markedLink, await run(linkStyle))
    assert.equal(markedLink[1], 'underline')
    const render = () => book.webContents.executeJavaScript('[getComputedStyle(document.body).backgroundImage,getComputedStyle(document.body).backgroundColor,getComputedStyle(document.body).getPropertyValue("--accent").trim()]')
    const [grain, paper, accent] = await render()
    assert.match(grain, /feTurbulence/)
    assert.equal(paper, await run('getComputedStyle(document.body).backgroundColor'))
    assert.equal(accent, await run('getComputedStyle(document.body).getPropertyValue("--accent").trim()'))
    book.webContents.debugger.attach('1.3')
    await book.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{media:'print'})
    assert.deepEqual((await render()).slice(0,2), ['none','rgb(255, 255, 255)'])
  } finally { book.destroy() }
  await theme('mist')
  assert.match((await typography('#preview'))[0], /,\s*serif$/)
  await appearance('modern')
  await appearance('theme')
  await run('document.querySelector("#app-settings .settings-close").click()')
  assert.match((await typography('#preview'))[0], /sans-serif$/)
  await theme('light')
  check('style is independent of paper, exported HTML carries every appearance choice, print omits texture')
  await edit('   ')
  await until(`!document.getElementById('preview').firstElementChild`)
  await openReading()
  assert.ok(await run(`document.querySelector('.reading-sample').offsetHeight > 0`))
  assert.deepEqual(await typography('.reading-sample'), await typography('#preview'))
  await closeReading()
  check('a blank document offers the same typography sample as the home page')
  await edit('```dot\ndigraph { Start -> Done }\n```\n')
  await until(`document.querySelector('#preview .code-diagram svg text')`)
  assert.match(await run(`document.querySelector('#preview .code-diagram').textContent`), /Start/)
  assert.match(await run(`__features.exportHtml()`), /<svg/)
  assert.match(await fs.readFile(file, 'utf8'), /digraph/)
  check('offline WASM renders real DOT; SVG exports without changing Markdown')
  for (const name of ['dark', 'midnight', 'inkstone', 'light']) {
    await theme(name)
    await until(`document.querySelector('#preview .code-diagram svg text')`)
    const filter = await run(`getComputedStyle(document.querySelector('#preview .code-diagram svg')).filter`)
    if (name === 'light') assert.equal(filter, 'none')
    else assert.match(filter, /^brightness\(0\.\d+\)$/)
  }
  check('all three night papers soften opaque diagram backgrounds and returning to light restores the original drawing')
  await edit('```dot\nthis is invalid\n```\n\n```plantuml\n@startuml\nBob -> Alice : hello\n@enduml\n```')
  await until(`document.querySelector('#preview').textContent.includes('Graphviz 无法渲染') && document.querySelector('#preview').textContent.includes('配置 PlantUML')`)
  assert.match(await run(`document.querySelector('#preview').textContent`), /Graphviz 无法渲染/)
  assert.match(await run(`document.querySelector('#preview').textContent`), /配置 PlantUML/)
  check('invalid DOT and unconfigured PlantUML retain source and show recovery')
  await save(cfg()); await run(`__features.render()`)
  await until(`document.querySelector('#preview .code-diagram svg')`)
  assert.match(await run(`document.querySelector('#preview .code-diagram').textContent`), /Bob/)
  assert.equal(await run(`document.querySelector('#preview svg rect[fill-opacity]')?.getAttribute('fill-opacity')`), '0')
  await fs.writeFile(path.join(process.cwd(),'verify/diagram-preview.png'), (await window.webContents.capturePage()).toPNG())
  await run(`window.ink.disable('bundled.plantuml')`); await until(`!document.querySelector('#preview .code-diagram')`)
  assert.match(await run(`document.querySelector('#preview code.language-plantuml').textContent`), /@startuml/)
  await run(`window.ink.enable('bundled.plantuml')`); await until(`document.querySelector('#preview .code-diagram')`)
  check('PlantUML official SVG traverses configured service IPC; disabling restores source')
  const malicious = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><image href="https://evil/image"/><a href="https://evil/"><text>x</text></a><rect width="10" height="10" style="fill:url(https://evil/f);filter:url(https://evil/f)"/><text style="fill:red;font-size:12px">safe</text></svg>'
  const sanitized = await run(`__features.safeSvg(${JSON.stringify(malicious)})`)
  assert.ok(!/script|foreignObject|<image|href=|url\(/i.test(sanitized)); assert.match(sanitized,/safe/); assert.match(sanitized,/fill:\s*red/)
  const untrusted = new BrowserWindow({show:false,webPreferences:{preload:path.join(temporary,'preload.cjs'),sandbox:true,contextIsolation:true}})
  await untrusted.loadURL('data:text/html,<h1>Untrusted</h1>')
  const denied = await untrusted.webContents.executeJavaScript(`window.mdr.serviceSettings().then(()=>false,()=>true)`)
  assert.equal(denied,true); untrusted.destroy()
  check('SVG removes executable and remote content; untrusted renderer cannot access service IPC')
  // X11 needs a mapped surface for :focus-within. Keep it mapped for
  // capturePage after resizing, otherwise Chromium can wait forever for a frame.
  window.showInactive()
  const exportInput = await focusTestWindow()
  try {
    await require('./export-renderer-checks.cjs')({ run, until, click, edit, save, cfg, file, temporary, svg, check })
    await require('./diagram-theme-checks.cjs')({ run, until, edit, theme, input: exportInput, temporary, check })
  } finally {
    exportInput.detach()
  }
  mode = 'diagram-slow'
  await edit('```plantuml\n@startuml\nSlow -> Server: pending\n@enduml\n```')
  await edit('# Navigation remains available\nReady while diagram waits.\n')
  assert.match(await run(`document.querySelector('#preview').textContent`),/Ready while diagram waits/)
  mode = 'normal'
  check('pending diagram service never blocks editing or navigation to newer content')
  await save(cfg({ key: 'test-secret-never-persist', rememberKey: false }))
  const publicSettings = await run('window.mdr.serviceSettings()')
  assert.equal(publicSettings.hasKey, true); assert.equal(publicSettings.keyStorage, 'session'); assert.ok(!JSON.stringify(publicSettings).includes('test-secret'))
  assert.ok(!(await fs.readFile(path.join(app.getPath('userData'), 'services.json'), 'utf8')).includes('test-secret'))
  check('session credentials never return through IPC or appear in settings on disk')
  const surfaceClick = (surface, label) => run(`(() => { const button = [...document.querySelectorAll('${surface} button')].find(b=>b.textContent===${JSON.stringify(label)}); if(!button) throw Error('missing ${surface} ${label}'); button.click() })()`)
  const invoke = id => run(`document.dispatchEvent(new CustomEvent('mdr-test-command',{detail:{id:${JSON.stringify(id)}}}))`)
  const finishChat = () => until(`document.querySelector('.ai-chat-panel .model-status')?.textContent.includes('已完成')`)
  const closeChat = () => surfaceClick('.ai-chat-panel', '收起')
  const endChat = async () => {
    await surfaceClick('.ai-chat-panel', '结束对话')
    await until(`!document.querySelector('.ai-chat-panel')`)
  }
  const finishTranslation = () => until(`document.querySelector('.translation-popover .model-status')?.textContent.includes('已完成')`)
  const closeTranslation = () => surfaceClick('.translation-popover', '关闭')
  await run(`document.dispatchEvent(new CustomEvent('mdr-test-command',{detail:{id:'toggle-editor'}}))`)
  const selectionNote = '# Model\nSome selected text.\nOUTSIDE_SELECTION\n'
  await edit(selectionNote); await select(8, 26)
  await run(`document.getElementById('editor-pane').dispatchEvent(new Event('pointerup'))`); await until(`!!document.querySelector('.selection-actions')`)
  mode = 'rich'
  const beforeSelection = requests
  await surfaceClick('.selection-actions', '解释')
  await until(`/已取消发送|已完成/.test(document.querySelector('.ai-chat-panel .model-status')?.textContent)`)
  assert.equal(requests, beforeSelection)
  assert.equal(selectionPrompts.length, 1)
  assert.ok(selectionPrompts[0].message.includes(new URL(base).host))
  assert.match(selectionPrompts[0].message, /18 个字符/)
  assert.match(selectionPrompts[0].message, /test-model/)
  assert.doesNotMatch(JSON.stringify(selectionPrompts[0]), /test-secret|\/v1|Note\.md|Some selected|OUTSIDE_SELECTION/)
  assert.ok(await run(`document.activeElement.matches('.model-composer textarea') && document.activeElement.value.includes('解释') && !document.querySelector('.model-message')`))
  check('cancelling the first toolbar question preserves the prompt, discloses only the target and scope, and sends nothing')
  approveSelection = true
  await surfaceClick('.ai-chat-panel', '发送'); await finishChat()
  assert.equal(selectionPrompts.length, 2)
  assert.equal(requests, beforeSelection + 1)
  assert.equal(received.at(-1).key, 'Bearer test-secret-never-persist')
  assert.match(received.at(-1).body.messages[1].content, /Some selected text/)
  assert.doesNotMatch(JSON.stringify(received.at(-1).body), /OUTSIDE_SELECTION|# Model/)
  assert.ok(!JSON.stringify(received.at(-1).body).includes(file))
  assert.ok(await run(`!!document.querySelector('.model-answer strong') && !!document.querySelector('.model-answer .katex')`))
  assert.equal(await run(`document.querySelectorAll('.model-answer img, .model-answer script, .model-answer iframe').length`), 0)
  assert.equal(await run(`document.querySelectorAll('.model-image-load').length`), 1)
  assert.equal(await run('window.bad'), undefined)
  assert.equal(imageRequests,0);await run(`document.querySelector('.model-image-load').click()`);await until(`!!document.querySelector('.model-answer img')?.complete`);assert.equal(imageRequests,1)
  check('reply image stays unloaded until clicked, then renders through an intercepted HTTPS image response')
  await settled('.ai-chat-panel')
  await fs.writeFile(path.join(process.cwd(),'verify/model-chat.png'), (await window.webContents.capturePage()).toPNG())
  check('selection opens a real sidebar and streams Markdown/math; images stay opt-in and model HTML is inert')
  const nFollow = received.length
  await run(`var q=document.querySelector('textarea[aria-label="向 AI 提问"]');q.value='可以举个例子吗？';q.dispatchEvent(new Event('input'))`)
  await surfaceClick('.ai-chat-panel','发送'); await until(`document.querySelectorAll('.model-message.assistant').length===2`); await finishChat()
  assert.equal(received.length,nFollow+1)
  assert.equal(selectionPrompts.length, 2)
  assert.equal(received.at(-1).body.messages.length,5)
  assert.equal(received.at(-1).body.messages.at(-1).content,'可以举个例子吗？')
  assert.equal(received.at(-1).body.messages[2].role,'user'); assert.equal(received.at(-1).body.messages[3].role,'assistant')
  check('follow-up carries the same selection and complete prior turn, without document paths')
  mode='normal'; await surfaceClick('.ai-chat-panel','新对话')
  await until(`document.querySelector('.ai-chat-panel .model-status')?.textContent.includes('已清空对话')`)
  assert.equal(await run(`document.querySelectorAll('.model-message').length`),0)
  await run(`var q=document.querySelector('textarea[aria-label="向 AI 提问"]');q.value='重新解释';q.dispatchEvent(new Event('input'))`)
  await surfaceClick('.ai-chat-panel','发送'); await finishChat()
  assert.equal(received.at(-1).body.messages.length,3)
  assert.equal(selectionPrompts.length, 2)
  await surfaceClick('.ai-chat-panel','插入本段后'); await until(`document.querySelector('.ai-chat-panel .model-status').textContent.includes('已写入')`)
  assert.match(await fs.readFile(file, 'utf8'), /解释：你好/)
  await closeChat()
  await run(`__features.editor.view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'z', code: 'KeyZ', metaKey: window.mdr.platform === 'darwin', ctrlKey: window.mdr.platform !== 'darwin', bubbles: true, cancelable: true
  }))`)
  assert.equal(await run('__features.editor.getContent()'), selectionNote)
  await run('__features.documentTools.save()')
  assert.equal(await fs.readFile(file, 'utf8'), selectionNote)
  check('new chat resets history and one undo restores the exact note after inserting an answer')
  await select(0,7)
  await invoke('bundled.translation.translate'); await finishTranslation()
  await run(`const lang=document.querySelector('select[aria-label="翻译目标语言"]');lang.value='English';lang.dispatchEvent(new Event('change'))`)
  assert.equal(await run(`document.querySelector('.translation-result').textContent`), '')
  assert.ok(await run(`[...document.querySelectorAll('.translation-popover button')].filter(b=>['复制译文','替换选文'].includes(b.textContent)).every(b=>b.disabled && b.hidden)`))
  await run(`document.querySelector('.translation-popover details').open = true`)
  await surfaceClick('.translation-popover','翻译'); await finishTranslation()
  assert.ok(await run(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.querySelector('.translation-popover').getBoundingClientRect().bottom <= innerHeight))))`))
  assert.match(received.at(-1).body.messages[0].content,/English/)
  assert.equal(await run(`document.querySelector('.translation-result').textContent`),'解释：你好')
  await settled('.translation-popover')
  await fs.writeFile(path.join(process.cwd(),'verify/translation-popover.png'), (await window.webContents.capturePage()).toPNG())
  await run(`__features.editor.typeText('new edit')`)
  await surfaceClick('.translation-popover','替换选文'); await until(`document.querySelector('.translation-popover .model-status').textContent.includes('文档已变化')`)
  assert.match(await run(`__features.editor.getContent()`),/new edit/)
  check('translation floats by the selection, switches language and rejects a stale write-back')
  await closeTranslation(); await run('__features.documentTools.save()')
  await save(cfg({provider:'ollama',endpoint:base,model:'local'}))
  await select(0,5)
  assert.equal((await run('window.mdr.serviceSettings()')).hasKey,false)
  approveSelection = false
  const beforeSummary = requests
  await invoke('bundled.ai-chat.summarize')
  await until(`document.querySelector('.ai-chat-panel .model-status')?.textContent.includes('已取消发送')`)
  assert.equal(requests, beforeSummary)
  assert.equal(selectionPrompts.length, 3)
  assert.match(selectionPrompts.at(-1).message, /local/)
  await closeChat()
  approveSelection = true
  await invoke('bundled.ai-chat.summarize'); await finishChat()
  assert.equal(selectionPrompts.length, 4)
  assert.equal(await run(`document.querySelector('.model-answer').textContent.trim()`),'本地总结')
  assert.match(received.at(-1).body.messages.at(-1).content,/总结/)
  assert.equal(received.at(-1).url,'/api/chat'); assert.equal(received.at(-1).key,undefined)
  check('sidebar consumes shared Ollama NDJSON; changing endpoint clears the previous key')
  await closeChat()
  await select(0, 5); await invoke('bundled.ai-chat.explain'); await finishChat()
  assert.equal(selectionPrompts.length, 4)
  const beforeSelectionSwitch = requests
  const changeLocalModel = model => save(cfg({ scope: 'model', provider: 'ollama', endpoint: base, model }))
  await changeLocalModel('temporary-model')
  await changeLocalModel('local')
  approveSelection = async () => { await changeLocalModel('replacement-model'); return true }
  await run(`var q=document.querySelector('.model-composer textarea'); q.value='再说一次'; q.dispatchEvent(new Event('input'))`)
  await surfaceClick('.ai-chat-panel', '发送')
  await until(`document.querySelector('.ai-chat-panel .model-status')?.textContent.includes('模型已更换，未发送')`)
  assert.equal(requests, beforeSelectionSwitch)
  assert.equal(selectionPrompts.length, 5)
  assert.match(selectionPrompts.at(-1).message, /本版 1 轮问答（[0-9]+ 个字符）/)
  assert.equal(await run(`document.querySelector('.model-composer textarea').value`), '再说一次')
  approveSelection = true
  await surfaceClick('.ai-chat-panel', '发送'); await finishChat()
  assert.match(selectionPrompts.at(-1).message, /replacement-model/)
  assert.equal(requests, beforeSelectionSwitch + 1)
  assert.equal(received.at(-1).body.messages.length, 5)
  check('same-target selections stay quick; changing models invalidates prior and pending approvals without losing the conversation')
  await closeChat(); await save(cfg()); await select(0,5); mode='slow'
  await invoke('bundled.ai-chat.explain'); await until(`document.querySelector('.model-answer')?.textContent.trim()==='partial'`)
  assert.ok(await run(`document.querySelector('.model-composer button:not([hidden])')?.textContent === '停止' && document.querySelector('.ai-chat-panel .model-output-actions').hidden`))
  await surfaceClick('.ai-chat-panel','停止')
  await until(`document.querySelector('.ai-chat-panel .model-status').textContent.includes('取消') && ![...document.querySelectorAll('.ai-chat-panel button')].find(b=>b.textContent==='发送').disabled`)
  assert.equal(await run(`[...document.querySelectorAll('.ai-chat-panel button')].find(b=>b.textContent==='插入本段后').disabled`),true)
  check('stopping streaming preserves partial text and prevents applying incomplete output')
  assert.match(await run(`document.querySelector('.model-composer textarea').value`), /解释/)
  mode = 'limited'
  for (const content of ['', '未完成的正文']) {
    await surfaceClick('.ai-chat-panel', '发送')
    await until(`document.querySelector('.ai-chat-panel .model-status').textContent.includes('思考中')`)
    assert.equal(await run(`document.querySelector('.model-composer textarea').value`), '')
    assert.ok(!('max_tokens' in received.at(-1).body))
    assert.equal(received.at(-1).body.messages.length, 3)
    finishLimited(content)
    await until(`document.querySelector('.ai-chat-panel .model-status').textContent.includes('长度上限')`)
    const message = await run(`document.querySelector('.model-message:last-child.incomplete').textContent`)
    assert.doesNotMatch(message, /private-reasoning/)
    assert.match(message, content ? /未完成的正文.*截断/s : /思考过程/)
    assert.match(await run(`document.querySelector('.model-composer textarea').value`), /解释/)
    assert.equal(await run(`[...document.querySelectorAll('.ai-chat-panel button')].find(b=>b.textContent==='插入本段后').disabled`), true)
  }
  check('thinking reveals no private text, length-limited answers keep a warning and never enter history, failed drafts return')
  mode='error'; await surfaceClick('.ai-chat-panel','发送'); await until(`document.querySelector('.ai-chat-panel .model-status').textContent.includes('401')`)
  assert.ok(!(await run(`document.querySelector('.ai-chat-panel').textContent`)).includes('secret provider'))
  mode='redirect'; const nRedirect=requests
  await surfaceClick('.ai-chat-panel','发送'); await until(`document.querySelector('.ai-chat-panel .model-status').textContent.includes('连接失败')`)
  assert.equal(requests,nRedirect+1)
  check('failed turns remain retryable and redirect never forwards credentials')
  mode = 'long'
  await surfaceClick('.ai-chat-panel', '发送'); await finishChat()
  assert.equal(received.at(-1).body.messages.length, 3)
  assert.equal(await run(`document.querySelector('.model-message:last-child .model-answer').textContent.trim()`), longReply)
  assert.equal(await run(`document.querySelector('.model-composer textarea').value`), '')
  assert.ok(await run(`[...document.querySelectorAll('.model-message.incomplete')].some(turn => /未完成的正文.*截断/s.test(turn.textContent))`))
  check('a retry can deliver a complete long answer while earlier truncated turns retain their warning')
  await endChat(); mode='normal'; await select(0,0)
  const beforeDocument = received.length
  const citeDocument = () => surfaceClick('.ai-chat-panel', '引用全文')
  const enterQuestion = question => run(`(() => {
    const field = document.querySelector('.model-composer textarea')
    field.value = ${JSON.stringify(question)}
    field.dispatchEvent(new Event('input'))
  })()`)
  for (const [text, message] of [['  \n', /为空/], ['文'.repeat(20001), /超过 20000/]]) {
    await edit(text)
    await askWithoutSelection()
    if (text.length > 20000) {
      assert.match(await run(`document.querySelector('.model-scope-note').textContent`), message)
      assert.ok(await run(`document.querySelector('.model-scope button:last-child').disabled`))
    } else {
      await citeDocument()
      assert.match(await run(`document.querySelector('.ai-chat-panel .model-status').textContent`), message)
    }
    assert.ok(await run(`!document.querySelector('.model-source blockquote').textContent && !!document.querySelector('.model-composer textarea:enabled')`))
    await closeChat()
  }
  const markdown = '---\ntitle: 全文问询\n---\n# Reader\n**Current** text.\n<!-- comment -->\n'
  await edit(markdown)
  await askWithoutSelection()
  await citeDocument()
  assert.equal(await run(`document.querySelector('.model-source[open] blockquote').textContent`), markdown)
  assert.ok(await run(`document.activeElement.matches('.model-composer textarea') && !document.activeElement.value && document.querySelector('.model-composer .model-primary').disabled`))
  assert.equal(documentPrompts.length, 0)
  await enterQuestion('主要内容是什么？')
  await run(`document.querySelector('.model-composer textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,bubbles:true}))`)
  await until(`document.querySelector('.ai-chat-panel .model-status').textContent.includes('已取消发送')`)
  assert.equal(documentPrompts.length, 1)
  assert.ok(documentPrompts[0].message.includes('Note.md') && documentPrompts[0].message.includes(new URL(base).host) && documentPrompts[0].message.includes('test-model'))
  assert.equal(await run(`document.activeElement.value`), '主要内容是什么？')
  assert.equal(received.length, beforeDocument)
  check('empty and oversized references stay local, full-text preview and cancelling by shortcut send nothing')
  approveDocument = true
  await surfaceClick('.ai-chat-panel','发送'); await finishChat()
  assert.equal(documentPrompts.length, 2)
  assert.equal(received.length, beforeDocument + 1)
  assert.equal(received.at(-1).body.messages.length, 3)
  assert.ok(received.at(-1).body.messages[1].content.includes(markdown))
  assert.equal(received.at(-1).body.messages[2].content, '主要内容是什么？')
  assert.ok(!JSON.stringify(received.at(-1).body).includes(file))
  assert.ok(await run(`[...document.querySelectorAll('.model-output-actions button')].every(b => b.hidden || b.textContent === '复制回答')`))
  await enterQuestion('还有哪些细节？')
  await surfaceClick('.ai-chat-panel','发送'); await finishChat()
  assert.equal(documentPrompts.length, 3)
  assert.equal(received.at(-1).body.messages.length, 5)
  check('confirmed document questions include only the previewed Markdown, question and current history, with separate approval for follow-ups')
  await edit('Updated document.\n')
  await enterQuestion('改了什么？')
  await surfaceClick('.ai-chat-panel','发送')
  assert.match(await run(`document.querySelector('.ai-chat-panel .model-status').textContent`), /文档已修改/)
  assert.equal(documentPrompts.length, 3)
  assert.equal(received.length, beforeDocument + 2)
  await surfaceClick('.ai-chat-panel','新对话')
  await until(`document.querySelector('.ai-chat-panel .model-status')?.textContent.includes('已清空对话')`)
  assert.equal(await run(`document.querySelector('.model-source[open] blockquote').textContent`), 'Updated document.\n')
  await surfaceClick('.ai-chat-panel','发送'); await finishChat()
  assert.equal(documentPrompts.length, 4)
  assert.equal(received.at(-1).body.messages.length, 3)
  assert.match(received.at(-1).body.messages[1].content, /Updated document/)
  assert.doesNotMatch(JSON.stringify(received.at(-1).body), /Current|全文问询|还有哪些细节/)
  check('edited documents require a fresh full-text preview and prior history is discarded')
  const beforeModelSwitch = received.length
  await enterQuestion('继续解释一下。')
  approveDocument = async () => {
    await save(cfg({ scope: 'model', model: 'other-model' }))
    return true
  }
  await surfaceClick('.ai-chat-panel','发送')
  await until(`document.querySelector('.ai-chat-panel .model-status').textContent.includes('模型已更换，未发送')`)
  assert.match(documentPrompts.at(-1).message, /test-model/)
  assert.equal(received.length, beforeModelSwitch)
  assert.equal(await run(`document.querySelector('.model-composer textarea').value`), '继续解释一下。')
  approveDocument = true
  await surfaceClick('.ai-chat-panel','发送'); await finishChat()
  assert.match(documentPrompts.at(-1).message, /other-model/)
  assert.equal(received.length, beforeModelSwitch + 1)
  assert.equal(received.at(-1).body.model, 'other-model')
  assert.equal(received.at(-1).body.messages.length, 5)
  assert.equal(received.at(-1).body.messages.at(-1).content, '继续解释一下。')
  approveDocument = false
  await endChat(); await save(cfg())
  check('changing models during full-text confirmation blocks the request until re-confirmed, keeping the same chat history')
  const noSelectionCount = received.length
  const hint = '.selection-actions[role="status"]'
  await select(0, 5)
  await run(`document.getElementById('editor-pane').dispatchEvent(new Event('pointerup'))`)
  await until(`!!document.querySelector('.selection-actions[role="toolbar"]')`)
  await select(0, 0) // Clear the live selection before its cached toolbar is invalidated.
  await askWithoutSelection()
  await invoke('go-home') // Same command as the keyboard shortcut, without a pointerdown.
  await until(`!__features.runtime.currentFile`)
  assert.equal(await run(`!!document.querySelector('.ai-chat-panel, body.ai-chat-open, ${hint}')`), false)
  await command('document-tools')
  const filterTools = query => run(`(() => {
    const input = document.querySelector('.tool-search input')
    input.value = ${JSON.stringify(query)}
    input.dispatchEvent(new Event('input'))
    return [...document.querySelectorAll('.tool-menu button')].filter(b => b.getClientRects().length).map(b => b.textContent)
  })()`)
  const toolKey = (key, isComposing = false) => run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
    key: ${JSON.stringify(key)}, isComposing: ${isComposing}, bubbles: true, cancelable: true
  }))`)
  assert.ok(await run(`document.activeElement.matches('.tool-search input')`))
  const tools = await filterTools('')
  assert.ok(!tools.some(label => /阅读排版|模型连接|图表服务/.test(label)))
  assert.equal(await run(`document.querySelectorAll('#app-settings :is(#settings-reading, #btn-model-settings, #btn-diagram-settings)').length`), 3)
  assert.deepEqual(await filterTools('导出PDF'), ['导出为 PDF'])
  assert.ok(await run(`document.querySelector('[data-command="export-pdf"]').disabled`))
  await toolKey('Enter')
  assert.deepEqual(await filterTools('打开书库'), ['打开文件夹'])
  assert.equal(await run(`document.querySelector('[data-command="open-folder"]').dataset.accelerator`), process.platform === 'darwin' ? '⇧⌘O' : 'Ctrl+Shift+O')
  await invoke('document-tools')
  assert.ok(await run(`document.activeElement.matches('.tool-search input') && document.activeElement.value === '打开书库' && document.querySelectorAll('dialog[open]').length === 1`))
  assert.deepEqual(await filterTools('全文搜索'), ['书库搜索与替换'])
  assert.deepEqual(await filterTools('未匹配工具名'), [])
  assert.ok(await run(`document.querySelector('.tool-status').textContent.includes('未找到') && ![...document.querySelectorAll('.tool-menu h3')].some(h => h.offsetWidth)`))
  await toolKey('Enter')
  assert.deepEqual(await filterTools('文档历史'), ['文档历史与恢复'])
  assert.equal(await run(`document.querySelector('.tool-menu button:not([hidden])').disabled`), true)
  await toolKey('Enter')
  await filterTools('文档与写作')
  await toolKey('ArrowDown')
  assert.equal(await run('document.activeElement.textContent'), '文档模板')
  await toolKey('ArrowUp')
  assert.ok(await run(`document.activeElement.matches('.tool-search input')`))
  assert.deepEqual(await filterTools('书库与工作区 每日'), ['每日笔记设置'])
  await toolKey('Enter', true)
  assert.ok(await run(`!!document.querySelector('dialog.tool-menu-dialog[open]')`))
  await toolKey('Enter')
  await until(`document.querySelector('dialog[open] h2')?.textContent === '每日笔记设置'`)
  await invoke('document-tools')
  assert.ok(await run(`!document.querySelector('dialog.tool-menu-dialog[open]') && document.querySelector('dialog[open] h2').textContent === '每日笔记设置'`))
  await close()
  check('tool search filters names and groups, skips disabled actions and ignores Enter while composing')
  await run(`__features.openFile(${JSON.stringify(file)})`)
  await command('document-tools')
  const searchTitle = '书库搜索与替换'
  const noteBeforeSearch = await fs.readFile(file, 'utf8')
  for (const term of ['查找', '搜索', '全文', '替换', '全文查找', '全文搜索', '书库 查找', '书库查找', '查找替换', '查找与替换', searchTitle]) {
    assert.deepEqual(await filterTools(term), [searchTitle], term)
  }
  assert.equal(await run(`document.querySelector('.tool-menu .tool-first').closest('section').getAttribute('aria-label')`), '书库与工作区')
  assert.equal(await run(`document.querySelector('.tool-menu .tool-first').dataset.accelerator`), process.platform === 'darwin' ? '⇧⌘F' : 'Ctrl+Shift+F')
  // Simulate a second tool adopting the same alias. An exact label wins, and
  // clearing the filter restores the unfiltered order.
  await run(`document.querySelector('[data-command=templates]').dataset.alias = '${searchTitle}'`)
  assert.deepEqual(await filterTools(searchTitle), [searchTitle, '文档模板'])
  assert.equal(await run(`document.querySelector('.tool-menu .tool-first').dataset.command`), 'advanced-search')
  assert.deepEqual(await filterTools(''), tools)
  await filterTools('查找')
  await toolKey('ArrowDown', true)
  await toolKey('Enter', true)
  assert.ok(await run(`document.activeElement.matches('.tool-search input')`))
  await toolKey('ArrowDown')
  assert.equal(await run('document.activeElement.dataset.command'), 'advanced-search')
  await toolKey('ArrowUp')
  await toolKey('Enter')
  await until(`document.querySelector('dialog[open] h2')?.textContent === '${searchTitle}'`)
  assert.ok(await run(`document.activeElement.matches('input[aria-label="搜索内容"]') &&
    !document.querySelector('dialog[open] .batch-preview, dialog[open] .search-hit')`))
  assert.equal(await fs.readFile(file, 'utf8'), noteBeforeSearch)
  await close()
  check('library search aliases yield a single labelled command, prefer exact names and open an untouched search dialog')
  await command('document-tools')
  assert.deepEqual(await filterTools('切换大纲'), ['切换大纲'])
  assert.equal(await run(`document.querySelector('[data-command="toggle-outline"]').disabled`), false)
  assert.deepEqual(await filterTools('阅读排版'), ['阅读排版'])
  await toolKey('Enter')
  await until(`document.querySelector('#reading-settings:popover-open') && !document.querySelector('dialog[open]')`)
  await until(`document.activeElement.matches('#reading-settings input:checked')`)
  await closeReading()
  assert.equal(await run('document.activeElement.id'), 'btn-reading-settings')
  check('command search keeps the active modal, shows platform shortcuts and invokes available settings')
  await askWithoutSelection()
  await closeChat()
  assert.equal(await run('document.activeElement.id'), 'btn-ai-reader')
  await invoke('bundled.ai-chat.explain')
  await run(`document.querySelector('${hint} button[aria-label="关闭提示"]').click()`)
  assert.equal(await run(`!!document.querySelector('${hint}')`), false)
  await invoke('bundled.translation.translate')
  assert.ok(await run(`!!document.querySelector('${hint}')`))
  await until(`!document.querySelector('${hint}')`)
  assert.equal(received.length, noSelectionCount)
  check('reader ignores a stale selection and clears on home while explicit selection commands retain local hints')

  // Hold the save open until the editor's delayed preview is already selectable.
  const duringSave = await run(`(async () => {
    const { editor, documentTools } = __features
    const save = editor.saveNow
    const next = 'Selected while saving.'
    try {
      editor.saveNow = async function (...args) {
        await save.apply(this, args)
        if (this.getContent() !== next) return
        await new Promise(resolve => setTimeout(resolve, 350))
        const paragraph = document.querySelector('#preview p')
        if (paragraph?.textContent !== next) throw Error('Missing preview during save')
        getSelection().selectAllChildren(paragraph)
      }
      await documentTools.edit(editor.currentPath, editor.getContent(), next)
      return getSelection().toString()
    } finally {
      editor.saveNow = save
      getSelection().removeAllRanges()
    }
  })()`)
  assert.equal(duringSave, 'Selected while saving.')
  check('finishing a slow tool edit preserves the selection in the already rendered preview')

  await edit('# Reader\nA **bold idea** for selection.\n')
  await until(`document.querySelector('#preview p')?.textContent.includes('bold idea')`)
  await askWithoutSelection()
  await run(`getSelection().selectAllChildren(document.querySelector('#preview p'))`)
  // Keep the selection past the 250 ms editor debounce before using the toolbar.
  await run(`new Promise(resolve => setTimeout(resolve, 350))`)
  assert.equal(await run('getSelection().toString()'), 'A bold idea for selection.')
  await until(`!!document.querySelector('.selection-actions button') && document.querySelector('.selection-actions').textContent.includes('翻译')`)
  assert.equal(received.length, noSelectionCount)
  check('a fresh preview selection and its toolbar survive the pending edit timer')
  await surfaceClick('.selection-actions','解释'); await finishChat()
  assert.equal(received.length, noSelectionCount + 1)
  assert.equal(await run(`!!document.querySelector('.model-chat-guide:not([hidden])')`), false)
  assert.match(received.at(-1).body.messages[1].content,/A bold idea for selection/)
  assert.doesNotMatch(JSON.stringify(received.at(-1).body), /# Reader/)
  assert.equal(await run(`[...document.querySelectorAll('.ai-chat-panel button')].find(b=>b.textContent==='插入本段后').disabled`),true)
  await run(`getSelection().removeAllRanges(); document.querySelector('.model-composer textarea').value = '保留草稿'; document.getElementById('btn-ai-reader').click()`)
  assert.equal(await run(`document.activeElement.value`), '保留草稿')
  assert.equal(received.length, noSelectionCount + 1)
  check('reading-view selection reveals the action strip; formatted source cannot be overwritten ambiguously')
  await closeChat()
  await invoke('bundled.translation.settings'); await until(`!!document.querySelector('input[aria-label="选中即译"]')`)
  await run(`document.querySelector('input[aria-label="选中即译"]').checked=true`); await click('保存设置'); await close()
  const beforeAuto=received.length
  await run(`document.querySelector('#preview p').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));const range2=document.createRange();range2.selectNodeContents(document.querySelector('#preview p'));getSelection().removeAllRanges();getSelection().addRange(range2);document.dispatchEvent(new Event('selectionchange'))`)
  await new Promise(resolve=>setTimeout(resolve,250));assert.equal(received.length,beforeAuto);assert.match(await run(`getSelection().toString()`),/bold idea/)
  await run(`document.querySelector('#preview p').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))`)
  await finishTranslation(); assert.equal(received.length,beforeAuto+1)
  const emptyAuto=received.length
  await run(`document.querySelector('#preview p').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));getSelection().removeAllRanges();document.querySelector('#preview p').dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))`)
  await new Promise(resolve=>setTimeout(resolve,250));assert.equal(received.length,emptyAuto);assert.equal(await run(`!!document.querySelector('.translation-popover')`),false)
  await run(`var again=document.createRange();again.selectNodeContents(document.querySelector('#preview p'));getSelection().addRange(again)`);await finishTranslation()

  await closeTranslation();await invoke('bundled.translation.settings');await until(`!!document.querySelector('input[aria-label="选中即译"]')`)
  await run(`document.querySelector('input[aria-label="选中即译"]').checked=false`);await click('保存设置');await close()
  check('opt-in automatic translation waits for completed selection and avoids requests while dragging')
  await invoke('bundled.ai-chat.explain');await finishChat()

  await run(`window.ink.disable('bundled.ai-chat')`)
  assert.equal(await run(`!!document.querySelector('.ai-chat-panel')`),false)
  await invoke('model-settings'); await until(`!!document.querySelector('dialog[open] input[aria-label="模型 API 根地址"]')`)
  assert.equal(await run("document.querySelectorAll('.model-settings fieldset').length"), 3)
  const modelBeforeProbe = await run('window.mdr.serviceSettings()')
  await run(`(() => {
    const field = document.querySelector('input[aria-label="模型名称"]')
    field.value = 'draft-probe'; field.dispatchEvent(new Event('input'))
  })()`)
  mode = 'error'
  await click('测试连接')
  await until(`document.querySelector('.model-connection-badge')?.dataset.state === 'failed'`)
  const errorText = await run("document.querySelector('.model-settings .tool-status').textContent")
  assert.match(errorText, /HTTP 401/)
  assert.doesNotMatch(errorText, /invoking remote method|secret provider failure/)
  mode = 'normal'
  await click('测试连接')
  await until(`document.querySelector('.model-connection-badge')?.textContent === '已连接 · draft-probe'`)
  assert.equal(received.at(-1).body.model, 'draft-probe')
  assert.deepEqual(received.at(-1).body.messages, [{ role: 'user', content: 'Reply with OK.' }])
  assert.deepEqual(await run('window.mdr.serviceSettings()'), modelBeforeProbe)
  check('model connection tests the unsaved model, displays success and failure, and sends a fixed probe')
  const setLimit = value => run(`(() => {
    const field = document.querySelector('.model-settings input[type=number]')
    field.value = '${value}'; field.dispatchEvent(new Event('input'))
  })()`)
  await setLimit('0'); await click('保存设置')
  await until(`document.querySelector('.model-settings .tool-status').textContent.includes('输出上限')`)
  assert.deepEqual(await run('window.mdr.serviceSettings()'), modelBeforeProbe)
  await setLimit('16384'); await click('保存设置')
  await until(`document.querySelector('.model-settings .tool-status').textContent.includes('已保存')`)
  assert.equal((await run('window.mdr.serviceSettings()')).maxTokens, 16384)
  await setLimit(''); await click('保存设置')
  await until(`window.mdr.serviceSettings().then(s=>s.maxTokens===undefined)`)
  await save(modelBeforeProbe)
  check('the user can set, validate and clear the output limit independently of the fixed connection probe')
  check('disabling chat disposes its UI but app-level model settings stay available')
  await close(); await run(`window.ink.disable('bundled.translation')`)
  const disabledCount=received.length
  await invoke('bundled.translation.translate'); assert.equal(received.length,disabledCount)
  await run(`document.getElementById('btn-ai-reader').click()`)
  await until(`document.querySelector('#pc-overlay.visible #pc-detail')?.dataset.id === 'bundled.ai-chat' && document.querySelector('#pc-list').getAttribute('aria-busy') === 'false'`)
  const beforeGuide = await run('__features.editor.getContent()')
  const beforeGuideRequests = [requests, selectionPrompts.length, documentPrompts.length]
  await run(`document.querySelector('#pc-tab-examples').click()`)
  const guide = await run(`document.querySelector('#pc-detail-content').textContent`)
  assert.match(guide, /设置.*模型连接/)
  assert.match(guide, /选中.*光合作用/)
  assert.match(guide, /选文和问题.*模型服务/)
  assert.match(guide, /「解释」.*首次.*发送选文/)
  assert.match(guide, /直接发送/)
  assert.match(guide, /侧栏.*引用选文.*回复/)
  assert.match(guide, /引用全文.*每次.*确认/)
  await run(`document.querySelector('#pc-tab-versions').click();document.querySelector('#pc-tab-examples').click()`)
  assert.equal(await run(`window.ink.list().find(p => p.id === 'bundled.ai-chat').state`), 'disabled')
  assert.equal(await run(`!!document.querySelector('.ai-chat-panel')`), false)
  assert.equal(await run('__features.editor.getContent()'), beforeGuide)
  assert.deepEqual([requests, selectionPrompts.length, documentPrompts.length], beforeGuideRequests)
  assert.equal(received.length, disabledCount)
  check('AI example explains setup, selection consent and replies without enabling, editing or sending')
  await run(`document.querySelector('.pc-close').click();document.getElementById('btn-tools').click()`)
  assert.ok(await run(`![...document.querySelectorAll('dialog[open] button')].some(b => ['解释选中文字','总结选中文字','翻译选中文字'].includes(b.textContent))`))
  await click('启用划词翻译…')
  await until(`document.querySelector('#pc-overlay.visible #pc-detail')?.dataset.id === 'bundled.translation' && document.querySelector('#pc-list').getAttribute('aria-busy') === 'false'`)
  assert.deepEqual(await run(`[...document.querySelectorAll('.pc-detail-tabs [role="tab"]')].map(t=>t.dataset.tab)`), ['about', 'versions'])
  for (const [key, next] of [['ArrowRight','versions'], ['ArrowRight','about'], ['ArrowLeft','versions'], ['Home','about'], ['End','versions']]) {
    await run(`document.querySelector('.pc-detail-tabs [aria-selected="true"]').dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true}))`)
    assert.equal(await run('document.activeElement.id'), 'pc-tab-' + next)
    assert.equal(await run(`document.getElementById('pc-detail-content').getAttribute('aria-labelledby')`), 'pc-tab-' + next)
  }
  check('plugins without examples skip the tab and keep correct keyboard focus and panel labels')
  await run(`document.querySelector('.pc-close').click()`)
  check('disabled AI entry points lead to the matching installed plugin without running a command')
  await run(`window.ink.enable('bundled.translation')`); await invoke('bundled.translation.translate'); await finishTranslation()
  await run(`window.ink.disable('bundled.translation')`)
  assert.equal(await run(`!!document.querySelector('.translation-popover')`),false)
  await run(`window.ink.enable('bundled.ai-chat');window.ink.enable('bundled.translation')`)
  mode='slow';await invoke('bundled.translation.translate');await until(`document.querySelector('.translation-result')?.textContent==='partial'`)
  await run(`window.ink.disable('bundled.translation')`);mode='normal'
  await invoke('bundled.ai-chat.explain');await finishChat();await closeChat();await run(`window.ink.enable('bundled.translation')`)
  check('disabling an active model plugin cancels its shared SDK session and releases the next consumer')

  check('translation toggles independently of chat and cleans up its surface')
  await select(0,4); mode='slow'
  await invoke('bundled.ai-chat.explain'); await until(`document.querySelector('.model-answer')?.textContent.trim()==='partial'`)
  const other=path.join(root,'Other.md');await fs.writeFile(other,'# Other\nAnother document.\n')
  await run(`__features.openFile(${JSON.stringify(other)})`)
  await until(`!document.querySelector('.ai-chat-panel')`)
  mode='normal'; await select(0,5); await invoke('bundled.ai-chat.explain'); await finishChat(); await closeChat()
  check('navigating to another document cancels old chat and a fresh request can run immediately')
  await save(cfg({plantumlUrl:base,diagramProvider:'kroki'}))
  assert.match(await run(`window.mdr.renderPlantuml('@startuml\\nAlice -> Bob: test\\n@enduml')`),/<svg/)
  await invoke('diagram-settings'); await until(`!!document.querySelector('select[aria-label="图表服务预设"]')`)
  const configBeforeTest=await run('window.mdr.serviceSettings()'), requestBeforeTest=requests
  mode = 'diagram-error'
  await click('测试连接'); await until(`document.querySelector('.tool-status.error')?.textContent.includes('503')`)
  mode = 'normal'
  await click('测试连接'); await until(`document.querySelector('.tool-status').textContent.includes('连接成功')`)
  assert.equal(await run(`document.querySelector('.tool-status').classList.contains('error')`), false)
  assert.equal(requests,requestBeforeTest+2);assert.deepEqual(await run('window.mdr.serviceSettings()'),configBeforeTest)
  check('Kroki transport and fixed non-sensitive connection test work end-to-end')
  await close(); window.setSize(760, 700)
  await until('innerWidth > 0 && innerWidth <= 760 && !document.hidden')
  await openReading()
  await settled('#reading-settings')
  await until(`document.getElementById('reading-limit').textContent === '当前栏宽 ' + document.getElementById('preview-scroll').clientWidth + ' px'`)
  assert.ok(await run(`(() => {
    const panel=document.getElementById('reading-settings'), box=panel.getBoundingClientRect()
    const trigger=document.getElementById('btn-reading-settings').getBoundingClientRect()
    const centre = trigger.left + trigger.width / 2
    return box.top >= trigger.bottom && box.left <= centre && box.right >= centre &&
      box.right <= innerWidth && box.left >= 0 && box.bottom <= innerHeight && panel.scrollWidth <= panel.clientWidth
  })()`))
  assert.ok(await run(`document.querySelector('#preview').getBoundingClientRect().right <= document.querySelector('#preview-scroll').getBoundingClientRect().right + 1`))
  await fs.mkdir(path.join(process.cwd(),'verify'), {recursive:true})
  await fs.writeFile(path.join(process.cwd(),'verify/reading-settings.png'), (await window.webContents.capturePage()).toPNG())
  check('narrow-window reading settings fit without horizontal overflow')
  await closeReading();await select(0,4);await invoke('bundled.ai-chat.explain');await finishChat()
  await settled('.ai-chat-panel')
  assert.ok(await run(`(() => {const box=document.querySelector('.ai-chat-panel').getBoundingClientRect(), status=document.querySelector('#statusbar').getBoundingClientRect();return box.right<=innerWidth && box.left>=0 && box.bottom<=status.top && box.top>=document.querySelector('#titlebar').getBoundingClientRect().bottom})()`))
  await fs.writeFile(path.join(process.cwd(),'verify/model-chat-narrow.png'),(await window.webContents.capturePage()).toPNG());await endChat()
  await invoke('bundled.translation.translate');await finishTranslation()
  await settled('.translation-popover')
  assert.ok(await run(`(() => {const box=document.querySelector('.translation-popover').getBoundingClientRect();return box.left>=0 && box.right<=innerWidth && box.bottom<=innerHeight})()`));await closeTranslation()
  check('narrow-window chat and translation stay within the viewport and keep status controls unobscured')

  await select(0, 0)
  await askWithoutSelection()
  assert.ok(await run(`document.querySelector('.ai-chat-panel').scrollWidth <= document.querySelector('.ai-chat-panel').clientWidth`))
  const beforeSwitch = received.length
  await citeDocument()
  await enterQuestion('请概括文档。')
  approveDocument = async () => {
    await run(`__features.openFile(${JSON.stringify(file)})`)
    return true
  }
  await surfaceClick('.ai-chat-panel', '发送')
  await until(`__features.runtime.currentFile === ${JSON.stringify(file)} && !document.querySelector('.ai-chat-panel')`)
  approveDocument = false
  assert.equal(await run(`!!document.querySelector('.ai-chat-panel, body.ai-chat-open')`), false)
  await edit('Private selection A.\nFresh selection B.\n')
  await select(0, 19); await invoke('bundled.ai-chat.explain'); await finishChat()
  assert.equal(received.length, beforeSwitch + 1)
  assert.match(received.at(-1).body.messages[1].content, /Private selection A/)
  assert.doesNotMatch(JSON.stringify(received.at(-1).body), /Another document|请概括文档/)
  check('late full-text confirmation after switching files cannot send either document or carry over history')
  const secondRequests = []
  secondServer = http.createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    secondRequests.push(JSON.parse(body))
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: 'New service response' } }] }))
  })
  await new Promise(resolve => secondServer.listen(0, '127.0.0.1', resolve))
  const secondEndpoint = `http://127.0.0.1:${secondServer.address().port}/v1`
  await surfaceClick('.ai-chat-panel', '模型连接')
  await until(`!!document.querySelector('input[aria-label="模型名称"]')`)
  await run(`const modelName=document.querySelector('input[aria-label="模型名称"]');modelName.value='another-model';modelName.dispatchEvent(new Event('input'))`)
  await click('保存设置'); await until(`document.querySelector('.ai-chat-panel .model-connection')?.textContent.includes('another-model')`)
  assert.equal(await run(`document.querySelectorAll('.ai-chat-panel .model-message').length`), 2)
  await run(`const endpointField=document.querySelector('input[aria-label="模型 API 根地址"]');endpointField.value=${JSON.stringify(secondEndpoint)};endpointField.dispatchEvent(new Event('input'))`)
  await click('保存设置'); await until(`!document.querySelector('.ai-chat-panel') && document.querySelector('.tool-status').textContent.includes('重新选中')`)
  await close()
  assert.equal(await run(`__features.editor.sourceSelection().from === __features.editor.sourceSelection().to`), true)
  await invoke('bundled.ai-chat.explain')
  await until(`document.querySelector('.selection-actions')?.textContent.includes('先在阅读视图或编辑器中选中')`)
  assert.equal(secondRequests.length, 0)
  approveSelection = false
  await select(21, 38); await invoke('bundled.ai-chat.explain')
  await until(`document.querySelector('.ai-chat-panel .model-status')?.textContent.includes('已取消发送')`)
  assert.equal(secondRequests.length, 0)
  assert.ok(selectionPrompts.at(-1).message.includes(new URL(secondEndpoint).host))
  assert.doesNotMatch(selectionPrompts.at(-1).message, /\/v1|Private selection A|Fresh selection B/)
  const beforeClosing = selectionPrompts.length
  approveSelection = async () => { await closeChat(); return true }
  await surfaceClick('.ai-chat-panel', '发送')
  await until(`!document.querySelector('.ai-chat-panel')`)
  assert.equal(secondRequests.length, 0)
  approveSelection = true
  await select(21, 38); await invoke('bundled.ai-chat.explain'); await finishChat()
  assert.equal(selectionPrompts.length, beforeClosing + 2)
  assert.equal(secondRequests.length, 1)
  assert.equal(secondRequests[0].messages.length, 3)
  assert.match(secondRequests[0].messages[1].content, /Fresh selection B/)
  assert.doesNotMatch(JSON.stringify(secondRequests[0]), /Private selection A|解释：你好/)
  await save(cfg()); await until(`!document.querySelector('.ai-chat-panel')`)
  check('switching servers clears previous selection and chat; the new server only receives a newly selected excerpt')

  await close();await select(0,4);mode='slow';await invoke('bundled.ai-chat.explain');await until(`document.querySelector('.model-answer')?.textContent.trim()==='partial'`)
  const promptsBeforeReload = selectionPrompts.length
  const duringRequest=new Promise(resolve=>ipcMain.once('app:renderer-ready',resolve));window.reload();await duringRequest
  await until(`window.ink?.list().filter(p=>p.state==='active').length===5 && !!__features.editor.currentPath`)
  await select(0, 0); await askWithoutSelection(); await closeChat()
  check('a fresh renderer never recovers the old source, transcript, or interrupted question')
  mode='normal';await select(0,4);await invoke('bundled.ai-chat.explain');await finishChat();await closeChat()
  assert.equal(selectionPrompts.length, promptsBeforeReload + 1)
  check('main-frame reload cancels the pending request, releases transport and resets selection consent')
  await run(`var prefs=JSON.parse(localStorage.getItem('inkleaf:plugin-preferences:v1')||'{}');prefs['bundled.ai-reader']=false;delete prefs['bundled.translation'];delete prefs['bundled.ai-chat'];localStorage.setItem('inkleaf:plugin-preferences:v1',JSON.stringify(prefs))`)
  const migrated=new Promise(resolve=>ipcMain.once('app:renderer-ready',resolve));window.reload();await migrated
  await until(`window.ink?.list().find(p=>p.id==='bundled.translation')?.state==='disabled' && window.ink?.list().find(p=>p.id==='bundled.ai-chat')?.state==='disabled'`)
  await invoke('model-settings');await until(`!!document.querySelector('input[aria-label="模型 API 根地址"]')`);await close()
  await run(`Promise.all([window.ink.enable('bundled.translation'),window.ink.enable('bundled.ai-chat')])`)
  const optedIn=new Promise(resolve=>ipcMain.once('app:renderer-ready',resolve));window.reload();await optedIn
  await until(`window.ink?.list().filter(p=>p.state==='active').length===5`)
  assert.equal((await run('window.mdr.serviceSettings()')).model,'test-model')
  check('legacy opt-out migrates once, explicit new opt-ins survive restart and shared settings remain intact')
  // A trusted click enables Chromium's beforeunload prompt. Run it after
  // the reload cases, which lack the native window's unload coordinator.
  const input = await focusTestWindow()
  await edit('# Reader\nA **bold idea** for selection.\n')
  await until(`!!document.querySelector('#preview strong')`)
  const beforeReaderClick = received.length
  // A document render can finish before the plugin refresh timer fires, e.g. at startup.
  const { readerButton, connected, selection } = await run(`(async () => {
    window.ink.disable('bundled.graphviz')
    await window.ink.enable('bundled.graphviz')
    await __features.render()
    const strong = document.querySelector('#preview strong')
    const range = document.createRange()
    range.selectNodeContents(strong)
    getSelection().removeAllRanges(); getSelection().addRange(range)
    await new Promise(resolve => setTimeout(resolve, 100))
    const rect = document.getElementById('btn-ai-reader').getBoundingClientRect()
    return {
      readerButton: { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) },
      connected: strong.isConnected, selection: getSelection().toString(),
    }
  })()`)
  assert.equal(connected, true, 'a delayed plugin refresh replaced the newer preview')
  assert.equal(selection, 'bold idea')
  const clickReader = async () => {
    for (const type of ['mousePressed', 'mouseReleased']) {
      await input.sendCommand('Input.dispatchMouseEvent', { ...readerButton, type, button: 'left', clickCount: 1 })
    }
  }
  const askAboutExcerpt = async (text, expected) => {
    await clickReader()
    await until(`document.querySelector('.model-composer .model-primary')?.textContent === '发送'`)
    assert.equal(await run(`document.querySelector('.model-source blockquote').textContent`), text)
    assert.equal(await run(`document.querySelector('.model-composer textarea').value`), '')
    assert.equal(received.length, expected)
    await enterQuestion('解释这段话')
    await surfaceClick('.ai-chat-panel', '发送'); await finishChat()
    assert.equal(received.length, expected + 1)
  }
  await askAboutExcerpt('bold idea', beforeReaderClick)
  assert.match(received.at(-1).body.messages[1].content, /bold idea/)
  assert.doesNotMatch(JSON.stringify(received.at(-1).body), /# Reader|for selection/)
  await endChat()
  await run('getSelection().removeAllRanges()')
  check('clicking the reading bar only attaches a fresh preview excerpt until explicitly sent')
  await select(2, 8)
  await run(`__features.editor.focus(); document.getElementById('btn-ai-reader').focus()`)
  assert.deepEqual(await run('__features.editor.sourceSelection()'), {from: 2, to: 8})
  await askWithoutSelection()
  await closeChat()
  assert.equal(received.length, beforeReaderClick + 1)
  await run('__features.editor.focus()')
  await until(`!!document.activeElement.closest('#editor-host')`)
  await askAboutExcerpt('Reader', beforeReaderClick + 1)
  assert.match(received.at(-1).body.messages[1].content, /Reader/)
  assert.doesNotMatch(JSON.stringify(received.at(-1).body), /bold idea|for selection/)
  await endChat()
  check('reading bar only uses an editor selection while the editor has focus')
  approveDocument = true
  await require('./chat-scope-checks.cjs')({
    run, until, check, edit, select, askWithoutSelection, surfaceClick, enterQuestion, finishChat, closeChat, endChat,
    received, documentPrompts, chapterPrompts, resetPrompts,
    approveReset(value) { permitReset = value }, approveDocument(value) { approveDocument = value },
  })
  await require('./chat-usage-checks.cjs')({
    window, run, until, check, edit, select, askWithoutSelection, surfaceClick, enterQuestion, finishChat, closeChat, endChat,
    received, documentPrompts, setMode(value) { mode = value }, save, cfg
  })
  await require('./chat-continuity-checks.cjs')({
    run, until, edit, select, file, other, askWithoutSelection, surfaceClick, enterQuestion, finishChat, closeChat, endChat,
    check, received, documentPrompts, selectionPrompts, setMode(value) { mode = value }, approveEnd(value) { permitEnd = value }, save, cfg
  })
  await require('./insertion-checks.cjs')({ run, until, edit, select, invoke, surfaceClick, finishChat, endChat, check, file, received })
  await require('./chat-workspace-checks.cjs')({
    setMode(value) { mode = value },
    window, run, until, edit, select, closeChat, endChat, enterQuestion, finishChat, check, received, file, other, citeDocument
  })
  console.log(`${checks} reading / diagram / model UI checks passed`)
  await flushSessionWrites(); window.destroy(); server.closeAllConnections(); server.close(); secondServer.closeAllConnections(); secondServer.close(); app.exit(0)
}).catch(error => { console.error(error); server?.closeAllConnections(); server?.close(); secondServer?.closeAllConnections(); secondServer?.close(); app.exit(1) })
