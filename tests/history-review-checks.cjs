const assert = require('node:assert/strict')
const fs = require('node:fs/promises')

module.exports = async ({ history, file, window, run, click, until, ready, command, check, prompts, refusedTitles }) => {
  const current = await fs.readFile(file, 'utf8')
  const rows = 'document.querySelectorAll(".history-list button")'
  const restore = 'document.querySelector(".history-dialog .tool-primary")'
  const heading = 'document.getElementById("history-heading").textContent'
  const diff = 'document.querySelector(".history-dialog .tool-diff")'
  const list = history.list
  // Return the matching snapshot in the middle. Use two snapshots in the
  // same second to ensure that the visible target still distinguishes them.
  history.list = async function (path) {
    const state = await list.call(this, path)
    const [same, first, earlier] = state.entries
    state.entries = [earlier, same, first].map((entry, i) => ({
      ...entry, at: '2026-12-29T16:47:08.' + (111 + i) + 'Z',
    }))
    return state
  }
  try { await command('document-history') } finally { history.list = list }
  assert.equal(await run(rows + '.length'), 3)
  assert.equal(await run(heading), '当前内容')
  assert.equal(await run(diff + '.textContent'), current)
  assert.equal(await run(restore + '.hidden'), true)
  assert.ok(await run(rows + '[1].textContent.includes("查看历史时自动保存")'))
  assert.deepEqual(await run('[...' + rows + '].map(b => b.textContent.includes("与当前内容相同"))'), [false, true, false])
  await run(rows + '[1].click()')
  await until(diff + '.textContent==="内容相同"')
  assert.ok(await run(restore + '.hidden'))
  check('history distinguishes the current text and equal snapshots by content, independent of list order')

  const version = history.version
  let release, started, replied
  const gate = new Promise(resolve => { release = resolve })
  const waiting = new Promise(resolve => { started = resolve })
  const done = new Promise(resolve => { replied = resolve })
  history.version = async function (...args) {
    history.version = version
    const entry = await version.apply(this, args)
    started()
    await gate
    replied()
    return entry
  }
  try {
    await run(rows + '[0].click()')
    await waiting
    assert.ok(await run(restore + '.hidden'))
    await run(rows + '[2].click()')
    await until('!' + restore + '.hidden')
  } finally {
    release()
    history.version = version
  }
  await done
  await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
  assert.equal(await run('document.querySelectorAll(".history-list button[aria-pressed=true]").length'), 1)
  assert.ok(await run(rows + '[2].matches("[aria-pressed=true]")'))
  const stamp = await run(rows + '[2].querySelector("time").textContent')
  assert.match(stamp, /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}\.113$/)
  assert.ok((await run(heading)).includes(stamp))
  assert.match(await run(diff + '.querySelector(".added").textContent'), /changed/)
  assert.match(await run(diff + '.querySelector(".removed").textContent'), /# Note/)
  assert.ok(await run('document.querySelector(".history-comparison").textContent.includes("− 为历史内容，+ 为当前内容")'))
  window.setContentSize(780, 540)
  await until('innerWidth===780')
  assert.ok(await run(`[...document.querySelectorAll(".history-dialog, .history-dialog .tool-body, .history-list button, .history-comparison")].every(e => e.scrollWidth <= e.clientWidth+1)`))
  window.setContentSize(1280, 900)
  check('a late history reply cannot replace the selected timestamp or diff, including same-second snapshots in a narrow dialog')

  refusedTitles.add('恢复历史版本')
  await click('恢复所选版本'); await ready()
  refusedTitles.delete('恢复历史版本')
  assert.ok(prompts.at(-1).message.includes('恢复到 ' + stamp + ' 的版本'))
  assert.ok(prompts.at(-1).message.includes('保留当前内容的快照'))
  assert.equal(await fs.readFile(file, 'utf8'), current)
  assert.equal(await run('__knowledge.editor.getContent()'), current)
  assert.ok((await run(heading)).includes(stamp))
  check('cancelling a dated restore leaves the document, source and selected preview intact')
  await click('恢复所选版本'); await ready()
  assert.equal(prompts.at(-1).message, prompts.at(-2).message)
  assert.equal(await fs.readFile(file, 'utf8'), '# Note\nfirst\n')
  assert.equal(await run('__knowledge.editor.getContent()'), '# Note\nfirst\n')
  const after = await history.list(file)
  assert.ok(after.entries[0].matchesCurrent)
  assert.equal((await history.version(file, after.entries[1].id)).content, current)
  check('real renderer + IPC restore the confirmed version and retain the former document in history')
}
