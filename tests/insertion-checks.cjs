const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')

module.exports = async ({ run, until, edit, select, invoke, surfaceClick, finishChat, endChat, check, file, received }) => {
  const first = '十二月的最后一个周末，我从北岸码头出发。'
  const next = '渡船缓缓靠岸。', item = '船票和行李', reply = '解释：你好'
  const note = paragraphs => [...paragraphs, '- ' + item].join('\n\n') + '\n'
  const original = note([first, next]), inserted = note([first, reply, next])
  const verify = async (source, paragraphs) => {
    assert.deepEqual(await readFile(file), Buffer.from(source))
    assert.equal(await run('__features.editor.getContent()'), source)
    await until('document.querySelectorAll("#preview > p").length === ' + paragraphs.length)
    assert.deepEqual(await run('[...document.querySelectorAll("#preview > p")].map(p => p.textContent)'), paragraphs)
    assert.equal(await run('document.querySelector("#preview li").textContent'), item)
  }
  const explain = async (selector, excerpt) => {
    const count = received.length
    await run(`(() => {
      const text = document.querySelector(${JSON.stringify(selector)}).firstChild
      const start = text.data.indexOf(${JSON.stringify(excerpt)})
      getSelection().setBaseAndExtent(text, start, text, start + ${excerpt.length})
    })()`)
    await until('!!document.querySelector(".selection-actions[role=toolbar]")')
    await surfaceClick('.selection-actions', '解释')
    await finishChat()
    assert.equal(received.length, count + 1)
    assert.equal(await run('document.querySelector(".model-source blockquote").textContent'), excerpt)
  }
  const insert = async () => {
    await surfaceClick('.ai-chat-panel', '插入本段后')
    await until('document.querySelector(".ai-chat-panel .model-status")?.textContent.includes("已写入")')
    await verify(inserted, [first, reply, next])
    await endChat()
  }

  await edit(original)
  await select(0, 0)
  await verify(original, [first, next])
  for (const phrase of ['最后一个周末', '北岸码头出发。']) {
    await explain('#preview > p', phrase)
    await insert()
    await run(`__features.editor.view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'z', code: 'KeyZ', metaKey: window.mdr.platform === 'darwin',
      ctrlKey: window.mdr.platform !== 'darwin', bubbles: true, cancelable: true
    }))`)
    await run('__features.documentTools.save()')
    await verify(original, [first, next])
  }
  check('mid-sentence and sentence-end excerpts both insert after the paragraph and undo restores the exact bytes')

  await explain('#preview > p', first)
  await insert()
  await invoke('close-tab')
  await until('__features.runtime.currentFile !== ' + JSON.stringify(file))
  await run('__features.openFile(' + JSON.stringify(file) + ', { newTab: true })')
  await verify(inserted, [first, reply, next])
  check('a whole-paragraph answer survives closing the tab and reopening the saved file')

  await explain('#preview li', item)
  assert.deepEqual(await run(`[...document.querySelectorAll('.model-output-actions button:enabled')]
    .filter(b => b.getClientRects().length).map(b => b.textContent)`), ['复制回答'])
  await endChat()
  await run('getSelection().removeAllRanges()')
  await verify(inserted, [first, reply, next])
  check('a list selection offers copy only and leaves the note unchanged')
}
