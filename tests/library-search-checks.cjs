const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

module.exports = async ({ run, ready, click, command, until, window, temporary, requests, check, enter }) => {
  const root = path.join(temporary, 'filtered')
  const text = '---\ntags: [地理/河流]\nstatus: draft\n---\n\nRiver river Riverbank\n\n水位线\n'
  const notes = [
    ['笔记/甲.md', text], ['笔记/乙.md', text.replace('地理', '自然')],
    ['笔记/丙.md', text.replace('draft', 'done')], ['丁.md', text],
  ]
  await fs.mkdir(path.join(root, '笔记'), { recursive: true })
  for (const [name, content] of notes) await fs.writeFile(path.join(root, name), content)
  await run('__knowledge.openLibrary(' + JSON.stringify(root) + ')')
  window.setSize(780, 540)
  await until('innerWidth <= 780')
  requests.length = 0
  await command('advanced-search')
  const query = 'input[aria-label="搜索内容"]'
  const focused = selector => 'document.activeElement.matches(' + JSON.stringify(selector) + ')'
  const shown = selector => run('!!document.querySelector(' + JSON.stringify(selector) + ')?.offsetWidth')
  const results = () => run('[...document.querySelectorAll(".search-hit")].map(b => b.textContent)')
  const field = name => 'input[aria-label="' + name + '"]'
  const key = keyCode => {
    for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({ type, keyCode })
  }
  const tab = async selector => {
    key('Tab')
    await until(focused(selector))
  }
  const type = text => window.webContents.insertText(text)
  await until(focused(query))
  assert.equal(await run('[...document.querySelectorAll("dialog input")].filter(i=>i.offsetWidth).length'), 1)
  assert.ok(await run('document.activeElement.clientWidth > document.querySelector(".tool-body").clientWidth * .65'))
  assert.equal(await shown('.search-clear'), false)
  await type('水位线')
  enter()
  await until('document.querySelectorAll(".search-hit").length===4')
  await ready()
  const initial = await results()
  assert.deepEqual(requests, ['knowledge:search'])
  check('library search opens with one wide focused input and runs a plain four-file query')

  const filters = 'button[aria-controls="search-filters"]', replace = 'button[aria-controls="search-replacement"]'
  await tab('.library-query .tool-primary')
  await tab(filters)
  enter()
  await until('document.activeElement.getAttribute("aria-expanded")==="true"')
  await tab(replace)
  enter()
  await until('document.activeElement.getAttribute("aria-expanded")==="true"')
  assert.equal(await shown('.search-replacement .tool-hint'), false)
  for (const [label, value] of [['路径包含', '笔记'], ['标签（含子标签）', '#地理'], ['属性名', 'status'], ['属性值（可选）', 'draft']]) {
    await tab(field(label)); await type(value)
  }
  for (const label of ['区分大小写', '全字匹配', '正则表达式']) {
    await tab(field(label)); key('Space'); await until('document.activeElement.checked')
  }
  await tab(field('替换为')); await type('$1')
  await tab('.search-replace-row button')
  assert.ok(await shown('.search-replacement .tool-hint'))
  assert.ok(await run('document.querySelector(".search-replacement .tool-hint").textContent.includes("$1")'))
  await click('替换')
  assert.equal(await shown('.search-replacement .tool-hint'), false)
  await click('筛选')
  const summary = await run('document.querySelector(".search-summary").innerText')
  for (const word of ['笔记', '#地理', 'status', 'draft', '区分大小写', '全字匹配', '正则表达式']) assert.ok(summary.includes(word), summary)
  assert.ok(await run('document.querySelector(".tool-body").scrollWidth <= document.querySelector(".tool-body").clientWidth'))
  assert.deepEqual(await results(), initial)
  assert.equal(await run('document.querySelector(".library-query input").value'), '水位线')
  assert.deepEqual(requests, ['knowledge:search'])
  check('keyboard-reachable filters and replacement keep results and disclose the active scope, with capture help only for regex replacement')

  await run('document.querySelector(".library-query input").select()')
  await type('Riv(er)')
  enter()
  await until('document.querySelector(".tool-status").textContent==="1 篇文档，1 处匹配"')
  await ready()
  assert.match((await results())[0], /笔记\/甲\.md/)
  await click('替换')
  assert.equal(await run('document.querySelector(".search-replace-row input").value'), '$1')
  await click('预览替换'); await ready()
  assert.equal(await run('document.querySelector(".batch-apply").textContent'), '替换 1 个文件中的 1 处')
  await click('替换')
  assert.equal(await shown('.batch-apply'), false)
  await click('替换')
  assert.ok(await shown('.batch-apply'))
  await click('替换')
  await click('清空筛选')
  assert.ok(await run('!document.querySelector(".batch-preview")'))
  assert.equal(await shown('.search-clear'), false)
  await click('筛选')
  assert.ok(await run('[...document.querySelectorAll(".search-filters input")].every(i=>i.type==="checkbox" ? !i.checked : !i.value)'))
  assert.equal(await run('document.querySelector(".library-query input").value'), 'Riv(er)')
  await click('搜索'); await ready()
  assert.equal((await results()).length, 0)
  await click('关闭')
  assert.deepEqual(requests, ['knowledge:search', 'knowledge:search', 'knowledge:preview', 'knowledge:search'])
  for (const [name, content] of notes) assert.equal(await fs.readFile(path.join(root, name), 'utf8'), content)
  check('collapsed filters narrow both searches and previews, clearing them invalidates old writes without losing the query')
}
