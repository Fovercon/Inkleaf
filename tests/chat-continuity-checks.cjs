const assert = require('node:assert/strict')

// Exercise the actual renderer, IPC, and loopback server. Reopening must not
// reauthorize, resend, or accidentally add an interrupted turn to history.
module.exports = async function checkContinuity({ run, until, edit, select, file, other,
  askWithoutSelection, surfaceClick, enterQuestion, finishChat, closeChat, endChat,
  check, received, documentPrompts, selectionPrompts, setMode, approveEnd, save, cfg }) {
  const panel = label => surfaceClick('.ai-chat-panel', label)
  const waitReady = () => until(`!!document.querySelector('.model-composer textarea:enabled') &&
    document.querySelector('.model-composer .model-primary')?.textContent === '发送'`)
  const open = async () => {
    await run(`document.querySelector('#btn-ai-reader').click()`)
    await waitReady()
  }
  const state = () => run(`(() => {
    const text = selector => document.querySelector(selector).textContent
    return {
      draft: document.querySelector('.model-composer textarea').value,
      excerpt: text('.model-source blockquote'), expanded: document.querySelector('.model-source').open,
      transcript: text('.model-messages'), offset: document.querySelector('.model-messages').scrollTop
    }
  })()`)
  const counts = () => [received.length, selectionPrompts.length, documentPrompts.length]
  const switchTo = async path => {
    await run(`__features.openFile(${JSON.stringify(path)}, {newTab:true})`)
    await until(`__features.runtime.currentFile === ${JSON.stringify(path)} && !document.querySelector('.ai-chat-panel')`)
  }
  const excerpt = '最后一个周末'
  const note = '十二月的最后一个周末，我从北岸码头出发。\n\n下一段。\n'
  await edit(note)
  await select(0, 0)
  await until(`document.querySelector('#preview p')?.textContent.includes('周末')`)
  const highlight = () => run(`(() => {
    const node = document.querySelector('#preview p').firstChild
    const start = node.textContent.indexOf('最后一个周末')
    getSelection().setBaseAndExtent(node, start, node, start + 6)
  })()`)
  const initial = counts()
  await highlight(); await open()
  assert.equal((await state()).excerpt, excerpt)
  assert.equal((await state()).draft, '')
  assert.deepEqual(counts(), initial)
  await closeChat()
  await run('getSelection().removeAllRanges()')
  await highlight()
  await until(`document.querySelector('.selection-actions')?.textContent.includes('解释')`)
  await surfaceClick('.selection-actions', '解释')
  await finishChat()
  assert.equal(received.length, initial[0] + 1)
  const one = counts()
  await enterQuestion('再讲讲这个周末')
  const first = await state()
  for (let i = 0; i < 3; i++) {
    await closeChat()
    assert.equal(await run('getSelection().toString()'), excerpt)
    await open()
    assert.deepEqual(await state(), first)
    assert.deepEqual(counts(), one)
  }
  await closeChat(); await run('getSelection().removeAllRanges()'); await open()
  assert.deepEqual(await state(), first)
  await closeChat(); await highlight(); await open()
  assert.deepEqual(await state(), first)
  assert.deepEqual(counts(), one)
  check('one explicit explanation stays one request through three reopenings, deselection and manual reselection')

  await closeChat(); await run('getSelection().removeAllRanges()')
  await edit('原文已删除。\n'); await open()
  await panel('发送')
  assert.match(await run("document.querySelector('.ai-chat-panel .model-status').textContent"), /文档已修改/)
  assert.deepEqual(counts(), one)
  assert.equal((await state()).draft, first.draft)
  await endChat(); await edit(note); await select(0, 0)
  check('restored excerpts stay readable but cannot send withdrawn text after an edit')

  await askWithoutSelection(); await panel('引用全文')
  setMode('long')
  for (const prompt of ['第一问', '第二问']) {
    await enterQuestion(prompt); await panel('发送'); await finishChat()
  }
  setMode('normal')
  await enterQuestion('第三问，仅在窗口内')
  await run(`document.querySelector('.model-source').open = true; document.querySelector('.model-messages').scrollTop = 150`)
  const full = await state(), before = counts()
  assert.equal(full.excerpt, note)
  assert.equal(full.offset, 150)
  assert.match(full.transcript, /第一问.*第二问/s)
  await closeChat(); await open()
  assert.deepEqual(await state(), full)
  await run(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }))`)
  assert.equal(await run(`!!document.querySelector('.ai-chat-panel')`), false)
  await open(); assert.deepEqual(await state(), full)
  await switchTo(other)
  await select(0, 0); await askWithoutSelection(); await panel('引用全文')
  await enterQuestion('另一个文档的草稿')
  const second = await state()
  assert.equal(second.transcript, '')
  assert.notEqual(second.excerpt, note)
  await switchTo(file); await open()
  assert.deepEqual(await state(), full)
  assert.deepEqual(counts(), before)
  await panel('发送'); await finishChat()
  assert.equal(received.at(-1).body.messages.length, 7)
  assert.doesNotMatch(JSON.stringify(received.at(-1).body), /另一个文档的草稿/)
  assert.equal(documentPrompts.length, before[2] + 1)
  check('collapse, Escape and tab return restore two turns, draft, source, scroll and confirmed follow-up context')

  await enterQuestion('清空前确认')
  const keep = await state()
  approveEnd(false)
  await panel('结束对话'); await waitReady()
  assert.deepEqual(await state(), keep)
  approveEnd(true); await endChat()
  await askWithoutSelection(); await closeChat()
  await switchTo(other); await open()
  assert.deepEqual(await state(), second)
  assert.ok(await run(`![localStorage,sessionStorage].some(store => JSON.stringify(store).includes('另一个文档的草稿'))`))
  await closeChat()
  await save(cfg({ endpoint: cfg().endpoint + '/different' }))
  await askWithoutSelection(); await closeChat()
  await save(cfg())
  await askWithoutSelection(); await closeChat()
  check('ending is confirmed and per document, switching providers also clears collapsed conversations')

  await switchTo(file)
  await askWithoutSelection(); await panel('引用全文')
  setMode('slow')
  await enterQuestion('中途收起的问题'); await panel('发送')
  await until(`document.querySelector('.model-answer')?.textContent.trim() === 'partial'`)
  const interrupted = counts()
  await closeChat(); setMode('normal'); await open()
  assert.match((await state()).transcript, /partial.*未完成/s)
  assert.equal((await state()).draft, '中途收起的问题')
  assert.deepEqual(counts(), interrupted)
  await panel('发送'); await finishChat()
  assert.equal(received.at(-1).body.messages.length, 3)
  assert.doesNotMatch(JSON.stringify(received.at(-1).body), /partial/)
  check('collapse stops streaming, retains a marked partial answer and excludes it from retry history')

  await enterQuestion('旧连接的草稿'); await closeChat()
  const previous = counts()
  await save(cfg({ model: '' }))
  await run("document.querySelector('#btn-ai-reader').click()")
  await until("document.querySelector('.model-connection')?.textContent.includes('尚未配置')")
  await save(cfg({ endpoint: cfg().endpoint + '/new' }))
  await until("!document.querySelector('.ai-chat-panel')")
  await askWithoutSelection(); await closeChat(); await save(cfg())
  assert.deepEqual(counts(), previous)
  check('clearing the model name cannot turn an existing conversation into a first-connection draft')
}
