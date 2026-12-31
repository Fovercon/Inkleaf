const assert = require('node:assert/strict')

module.exports = async ({ run, until, check, click, close, askWithoutSelection, base, received,
  selectionPrompts, documentPrompts, disconnect, allowFullText }) => {
  const field = 'document.querySelector(".model-composer textarea")'
  const source = 'document.querySelector(".model-source blockquote")'
  const primary = 'document.querySelector(".ai-chat-panel .model-primary")'
  const panel = 'document.querySelector("#ai-chat-panel")'
  const action = () => run(primary + '.focus();' + primary + '.click()')
  const write = text => run(field + '.value=' + JSON.stringify(text) + ';' + field + '.dispatchEvent(new Event("input"))')
  const openSettings = async () => {
    await until(primary + '?.textContent==="连接模型" && !' + primary + '.disabled')
    await action()
    await until('document.querySelector("dialog.model-settings[open] .model-save:enabled")')
  }
  const connect = async () => {
    await openSettings()
    await run(`(() => {
      for (const [label, text] of [['模型 API 根地址', ${JSON.stringify(base + '/v1')}], ['模型名称', 'test-model']]) {
        const input = document.querySelector('dialog [aria-label="' + label + '"]')
        input.value = text; input.dispatchEvent(new Event('input'))
      }
    })()`)
    await click('保存设置')
    await until('document.querySelector("dialog .tool-status").textContent.includes("已保存模型连接")')
    await close()
    await until('document.querySelector(".ai-chat-panel .model-connection")?.textContent.includes("test-model")')
  }
  const clear = async () => {
    await disconnect()
    await until('!' + panel)
  }
  const offline = () => {
    assert.equal(received.length, 0)
    assert.equal(documentPrompts.length, 0)
    assert.equal(selectionPrompts.length, 0)
  }

  await askWithoutSelection()
  await write('直接提问草稿')
  await connect()
  assert.equal(await run(primary + '.textContent'), '发送')
  assert.equal(await run(field + '.value'), '直接提问草稿')
  assert.equal(await run(source + '.textContent'), '')
  offline()
  await clear()
  check('first setup updates an open guide without reading a quote or starting a conversation')

  await run('getSelection().selectAllChildren(document.querySelector("#preview p"));document.querySelector("#btn-ai-reader").click()')
  await until(source + '?.textContent==="Some selected text."')
  await write('保留选文草稿')
  await openSettings()
  await close()
  for (const stage of ['cancel', 'save']) {
    if (stage === 'save') await connect()
    assert.equal(await run(field + '.value'), '保留选文草稿')
    assert.equal(await run(source + '.textContent'), 'Some selected text.')
    assert.equal(await run('[...CSS.highlights.get("inkleaf-chat-selection")][0].toString()'), 'Some selected text.')
    offline()
  }
  await action()
  await until('document.querySelector(".ai-chat-panel .model-status")?.textContent.includes("已取消发送")')
  assert.equal(received.length, 0)
  assert.equal(selectionPrompts.length, 1)
  assert.ok(selectionPrompts.pop().message.includes(new URL(base).host))
  await clear()
  check('offline preview selection and draft survive cancelled settings and first configuration; only explicit send prompts for consent')

  await askWithoutSelection()
  const preview = 'document.querySelector(".model-scope button:last-child")'
  assert.ok(await run(preview + '.offsetWidth > 0 && ' + preview + '.textContent==="引用全文"'))
  await run(preview + '.click()')
  await until('!!document.querySelector(".model-source[open] blockquote")')
  const original = await run('__features.editor.getContent()')
  assert.equal(await run(source + '.textContent'), original)
  await write('保留全文草稿')
  await run(field + '.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",ctrlKey:true,bubbles:true}))')
  assert.equal(await run('!!document.querySelector("dialog[open]")'), false)
  offline()
  await openSettings()
  await close()
  assert.equal(await run(field + '.value'), '保留全文草稿')
  await connect()
  assert.equal(await run(field + '.value'), '保留全文草稿')
  assert.equal(await run(source + '.textContent'), original)
  assert.equal(await run(primary + '.textContent'), '发送')
  offline()
  allowFullText(true)
  await action()
  await until('document.querySelector(".ai-chat-panel .model-status")?.textContent.includes("已完成")')
  assert.equal(documentPrompts.length, 1)
  assert.equal(received.length, 1)
  assert.equal(received[0].body.messages.at(-1).content, '保留全文草稿')
  assert.ok(received[0].body.messages[1].content.includes(original.trim()))
  allowFullText(false)
  await write('再问一次')
  await action()
  await until('document.querySelector(".ai-chat-panel .model-status")?.textContent.includes("已取消发送")')
  assert.equal(documentPrompts.length, 2)
  assert.equal(received.length, 1)
  assert.equal(await run(field + '.value'), '再问一次')
  documentPrompts.length = 0
  await clear()
  check('local full-text preview and cancelled setup send nothing; setup retains the draft and each full-text question requires consent')
}
