// Main-process settings and secret workflow with a controlled OS encryption adapter.
// This verifies adapter usage / restart semantics; native OS vault availability is separate.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
const require = createRequire(import.meta.url), temp = await mkdtemp(path.join(tmpdir(), 'inkleaf-service-store-'))
const encryptionKey = randomBytes(32), handlers = new Map(), chunks = []
const frame = { url: 'app://local/index.html' }, event = { senderFrame: frame, sender: { id: 1, mainFrame: frame, once() {}, on() {}, removeListener() {}, isDestroyed: () => false, send: (_, value) => chunks.push(value) } }
let available = true, encrypted = 0, decrypted = 0, auth
const api = {
  app: { isPackaged: true, getPath: () => temp },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (id, fn) => handlers.set(id, fn) },
  safeStorage: {
    isEncryptionAvailable: () => available, getSelectedStorageBackend: () => available ? 'gnome_libsecret' : 'basic_text',
    encryptString(value) { encrypted++; const nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce); return Buffer.concat([nonce, cipher.update(value), cipher.final(), cipher.getAuthTag()]) },
    decryptString(value) { decrypted++; const cipher = createDecipheriv('aes-256-gcm', encryptionKey, value.subarray(0,12)); cipher.setAuthTag(value.subarray(-16)); return Buffer.concat([cipher.update(value.subarray(12,-16)),cipher.final()]).toString() },
  },
}
globalThis.__serviceTestElectron = api
const target = path.join(temp, 'host.cjs')
await build({ entryPoints:['src/main/services-host.ts'], outfile:target, bundle:true, platform:'node',format:'cjs',logLevel:'silent', plugins:[{name:'os-vault-adapter',setup(build){build.onResolve({filter:/^electron$/},()=>({path:'electron',namespace:'vault'}));build.onLoad({filter:/.*/,namespace:'vault'},()=>({contents:'module.exports = globalThis.__serviceTestElectron',loader:'js'}))}}] })
const restart = () => { delete require.cache[require.resolve(target)]; handlers.clear(); require(target).registerServiceIpc() }
const invoke = (name, arg, source = event) => handlers.get('services:' + name)(source, arg)
const settings = { plantumlUrl:'',provider:'compatible',endpoint:'https://example.com/v1',model:'test' }
const oldFetch = globalThis.fetch
try {
  restart(); await invoke('save',{...settings,key:'synthetic-secret',rememberKey:true})
  assert.equal(encrypted,1); const disk = await readFile(path.join(temp,'services.json'),'utf8');assert.ok(!disk.includes('synthetic-secret'));assert.ok(JSON.parse(disk).encryptedKey)
  assert.equal((await stat(path.join(temp,'services.json'))).mode & 0o777,0o600)
  restart();const state = await invoke('get');assert.equal(decrypted,1);assert.equal(state.hasKey,true);assert.equal(state.keyStorage,'encrypted');assert.ok(!JSON.stringify(state).includes('synthetic-secret'))
  globalThis.fetch = async (_url, options) => { auth=options.headers.Authorization; return new Response(JSON.stringify({choices:[{message:{content:'test output'}}]}),{headers:{'Content-Type':'application/json'}}) }
  const request = { id:'request-123', action:'explain', text:'selection', destination:{provider:settings.provider,endpoint:settings.endpoint} }
  assert.equal(await invoke('model',request),'test output');assert.equal(auth,'Bearer synthetic-secret')
  for (const destination of [undefined, {...request.destination, provider:'ollama'}, {...request.destination, endpoint:'https://elsewhere.example/v1'}]) {
    await assert.rejects(() => invoke('model', {...request, destination}), /重新选择文字/)
  }
  console.log('PASS encrypted settings use the vault, remain private, and survive restart')
  const probe = { provider: settings.provider, endpoint: settings.endpoint, model: 'draft-model' }
  const before = await readFile(path.join(temp, 'services.json'), 'utf8')
  const messageCount = chunks.length
  await invoke('test-model', probe)
  assert.equal(auth, 'Bearer synthetic-secret')
  await invoke('test-model', { ...probe, endpoint: 'https://different.example/v1' })
  assert.equal(auth, undefined)
  await invoke('test-model', { ...probe, endpoint: 'https://different.example/v1', key: 'draft-key' })
  assert.equal(auth, 'Bearer draft-key')
  await invoke('test-model', { ...probe, key: 'temporary-test' })
  assert.equal(auth, 'Bearer temporary-test')
  assert.equal(chunks.length, messageCount)
  assert.equal(await readFile(path.join(temp, 'services.json'), 'utf8'), before)
  assert.deepEqual(await invoke('get'), state)
  await assert.rejects(() => invoke('test-model', probe, { ...event, senderFrame: {} }), /仅主窗口/)
  console.log('PASS model probes bind saved keys to the original provider and URL, and never save draft inputs or broadcast output')
  await invoke('save',{...settings,scope:'diagram',plantumlUrl:'https://kroki.io',diagramProvider:'kroki',endpoint:'https://stale.example/v1',provider:'ollama',model:'stale',clearKey:true})
  const afterDiagram = await invoke('get');assert.equal(afterDiagram.endpoint,settings.endpoint);assert.equal(afterDiagram.provider,'compatible');assert.equal(afterDiagram.hasKey,true);assert.equal(afterDiagram.diagramProvider,'kroki')
  await invoke('save',{...settings,scope:'model',model:'updated',maxTokens:16384,plantumlUrl:'https://stale.example/plantuml'})
  const afterModel=await invoke('get');assert.equal(afterModel.plantumlUrl,'https://kroki.io');assert.equal(afterModel.diagramProvider,'kroki');assert.equal(afterModel.model,'updated');assert.equal(afterModel.hasKey,true)
  const documentQuestion = { ...request, action: 'chat', text: '# Document', question: 'Why?' }
  await assert.rejects(() => invoke('model', documentQuestion), /请重新确认发送/)
  await assert.rejects(() => invoke('model', { ...documentQuestion, confirmedModel: settings.model }), /模型已更换，未发送/)
  assert.equal(await invoke('model', { ...documentQuestion, confirmedModel: afterModel.model }), 'test output')
  assert.equal(await invoke('model', request), 'test output')
  console.log('PASS all chat requests require the approved model on the approved endpoint')
  restart();assert.equal((await invoke('get')).diagramProvider,'kroki');assert.equal((await invoke('get')).hasKey,true)
  assert.equal((await invoke('get')).maxTokens, 16384)
  console.log('PASS independent settings scopes preserve unrelated configuration and encrypted credentials across restart')
  await assert.rejects(() => invoke('save', { ...settings, scope: 'credential', endpoint: 'https://stale.example/v1' }), /已变更/)
  const cleared = await invoke('save', { ...settings, scope: 'credential' })
  assert.equal(cleared.hasKey, false)
  assert.equal(cleared.model, 'updated')
  assert.equal(cleared.maxTokens, 16384)
  assert.equal(cleared.diagramProvider, 'kroki')
  restart()
  assert.equal((await invoke('get')).hasKey, false)
  console.log('PASS clearing a saved key acts immediately on its endpoint without saving other draft fields')
  await writeFile(path.join(temp,'services.json'),JSON.stringify({...JSON.parse(disk),endpoint:'https://another.example/v1'}));restart();assert.equal((await invoke('get')).hasKey,false)
  console.log('PASS encrypted key is bound to the original provider and endpoint')
  available=false;await invoke('save',{...settings,key:'session-secret',rememberKey:true});assert.equal((await invoke('get')).keyStorage,'session');assert.ok(!(await readFile(path.join(temp,'services.json'),'utf8')).includes('session-secret'));restart();assert.equal((await invoke('get')).hasKey,false)
  console.log('PASS an unavailable secure vault uses session memory without plaintext fallback')
  for (const provider of ['compatible', 'ollama']) {
    const local = { ...settings, provider }
    await invoke('save', local)
    const question = { ...documentQuestion, destination: local, confirmedModel: local.model }
    const ollama = provider === 'ollama'
    for (const streaming of [true, false]) {
      for (const content of ['', '已收到的文字']) {
        chunks.length = 0
        const reasoning = 'private-reasoning'
        const message = ollama ? { thinking: reasoning, content } : { reasoning_content: reasoning, content }
        const obj = ollama ? { message, done: true, done_reason: 'length' }
          : { choices: [{ [streaming ? 'delta' : 'message']: message, finish_reason: 'length' }] }
        const data = JSON.stringify(obj)
        globalThis.fetch = async () => new Response(!streaming || ollama ? data : 'data: ' + data + '\n\ndata: [DONE]\n\n',
          { headers: { 'Content-Type': !streaming ? 'application/json' : ollama ? 'application/x-ndjson' : 'text/event-stream' } })
        await assert.rejects(() => invoke('model', question), content ? /长度上限.*截断/ : /长度上限.*思考/)
        assert.equal(chunks.map(c => c.text).join(''), content)
        assert.ok(!JSON.stringify(chunks).includes(reasoning))
        if (streaming && !content) assert.ok(chunks.some(c => c.thinking))
      }
    }
  }
  console.log('PASS length limits preserve partial text and flag empty answers for SSE, NDJSON and JSON without forwarding reasoning')
  await invoke('save', settings)
  const chat = { ...documentQuestion, confirmedModel: settings.model, includeUsage: true }
  const usage = { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, completion_tokens_details: { reasoning_tokens: 6 },
    prompt_cache_hit_tokens: 32, prompt_cache_miss_tokens: 88, private_data: 'omit this field' }
  const content = { choices: [{ delta: { content: 'answer' }, finish_reason: 'stop' }], usage }
  const eventsWithUsage = [content, { choices: [], usage }].map(data => 'data: ' + JSON.stringify(data) + '\n\n').join('')
  let calls = 0
  const respond = data => async (_url, options) => {
    calls++
    const body = JSON.parse(options.body)
    assert.deepEqual(body.stream_options, { include_usage: true })
    assert.ok(!('includeUsage' in body))
    return new Response(data, { headers: { 'Content-Type': 'text/event-stream' } })
  }
  globalThis.fetch = respond(eventsWithUsage + 'data: [DONE]\n\n')
  const completion = () => handlers.get('services:model')(event, chat, true)
  chunks.length = 0
  assert.deepEqual(await completion(), {
    text: 'answer', usage: { input: 120, output: 30, total: 150, cacheHit: 32, cacheMiss: 88, reasoning: 6 },
  })
  assert.equal(calls, 1)
  assert.deepEqual(chunks, [{ id: chat.id, text: 'answer' }])
  assert.equal(await invoke('model', chat), 'answer')
  globalThis.fetch = respond(eventsWithUsage)
  await assert.rejects(completion, /中断/)
  globalThis.fetch = respond('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n')
  assert.equal((await completion()).usage, undefined)
  assert.equal(calls, 4)
  console.log('PASS one completed request returns sanitized usage once, interrupted and subsequent requests do not inherit counters')
  await invoke('save', { ...settings, maxTokens: 12000 })
  let release
  const pending = new Promise(resolve => { release = resolve })
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body)
    if (body.max_tokens === 12000) await pending
    else assert.equal(body.max_tokens, 32)
    return new Response('{"choices":[{"message":{"content":"ok"}}]}', { headers: { 'Content-Type': 'application/json' } })
  }
  const answer = invoke('model', request)
  await assert.rejects(() => invoke('model', request), /正在进行/)
  try { await invoke('test-model', probe) } finally { release() }
  assert.equal(await answer, 'ok')
  console.log('PASS a connection test has an independent slot while another generation is rejected')
  // Observe deadline extensions without making this test sleep for 90 seconds.
  const originalTimer = globalThis.setTimeout
  let renewals = 0
  try {
    globalThis.setTimeout = (fn, delay, ...args) => {
      const timer = originalTimer(fn, delay, ...args)
      if (delay === 90000) timer.refresh = () => { renewals++; return timer }
      return timer
    }
    const events = [': keep-alive', 'data: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}',
      'data: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}', 'data: {"choices":[{"delta":{"content":"ready"}}]}', 'data: [DONE]']
    globalThis.fetch = async () => new Response(new ReadableStream({
      start(controller) {
        for (const line of events) controller.enqueue(new TextEncoder().encode(line + '\n\n'))
        controller.close()
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } })
    chunks.length = 0
    assert.equal(await invoke('model', request), 'ready')
    assert.equal(renewals, 3)
    assert.equal(chunks.filter(c => c.thinking).length, 1)
    assert.ok(!JSON.stringify(chunks).includes('hidden'))
  } finally { globalThis.setTimeout = originalTimer }
  console.log('PASS only model progress renews the idle timeout and the thinking indicator is sent once')
  await assert.rejects(()=>invoke('get',undefined,{...event,senderFrame:{url:'app://local/index.html'}}),/仅主窗口/)
  await assert.rejects(()=>invoke('get',undefined,{...event,senderFrame:event.sender.mainFrame={url:'https://evil.example'}}),/不可信/)
  console.log('PASS child frames and untrusted origins cannot invoke secret services')
} finally { globalThis.fetch=oldFetch;delete globalThis.__serviceTestElectron;await rm(temp,{recursive:true,force:true}) }
