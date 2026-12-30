const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')

module.exports = async ({ library, command, run, click, until, check, window, key, enter }) => {
  const source = 'document.querySelector(".template-source")'
  const target = 'document.querySelector(\'input[aria-label="新文档路径（相对书库）"]\')'
  const title = 'document.querySelector(".template-preview output").textContent'
  const tabTo = async selector => {
    key('Tab')
    await until('document.activeElement.matches(' + JSON.stringify(selector) + ')')
  }
  const replace = async (field, value) => {
    await run(field + '.focus();' + field + '.select()')
    await window.webContents.insertText(value)
  }
  const previous = await run('__knowledge.runtime.currentFile')
  const before = await fs.readFile(previous, 'utf8')
  const templates = await run('localStorage.getItem("inkleaf.writing.v1")')
  window.setContentSize(780, 540)
  await command('templates')
  assert.deepEqual(await run('[...document.querySelectorAll(".tool-actions button")].map(b=>b.textContent)'),
    ['关闭', '插入当前文档', '用此模板新建'])
  assert.equal(await run('document.querySelector(".tool-primary").textContent'), '用此模板新建')
  assert.ok(await run('!document.querySelector(".template-management").open && document.activeElement.matches("dialog select")'))
  await run(`(() => {
    const select = document.querySelector('select[aria-label="选择模板"]')
    select.value = 'meeting'
    select.dispatchEvent(new Event('change'))
  })()`)
  await tabTo('input[aria-label="新文档路径（相对书库）"]')
  await replace(target, '十二月复盘.md')
  assert.equal(await run(title), '十二月复盘')
  assert.match(await run(source + '.value'), /^# {{title}}/)
  await tabTo('.template-source')
  await tabTo('.template-management summary')
  enter()
  await until('document.querySelector(".template-management").open')
  await until('document.querySelector(".template-delete").getBoundingClientRect().bottom <= document.querySelector(".tool-body").getBoundingClientRect().bottom')
  assert.deepEqual(await run('[...document.querySelectorAll(".template-management button")].map(b=>b.textContent)'),
    ['新模板', '保存模板', '删除模板'])
  await tabTo('input[aria-label="模板名称"]')
  await tabTo('.template-management button:first-of-type')
  await tabTo('.template-management button:nth-of-type(2)')
  await tabTo('.template-delete')
  assert.ok(await run(`(() => {
    const body = document.querySelector('.tool-body')
    const deleteRect = document.activeElement.getBoundingClientRect()
    return body.scrollWidth <= body.clientWidth && deleteRect.bottom <= body.getBoundingClientRect().bottom &&
      document.querySelector('.tool-primary').getBoundingClientRect().bottom <= innerHeight
  })()`))
  await tabTo('.tool-actions button:first-child')
  await tabTo('.tool-actions button:nth-child(2)')
  await tabTo('.tool-primary')
  check('narrow template dialog separates local management from document actions, with Tab and Enter access to each')
  const meeting = path.join(library, '十二月复盘.md')
  enter()
  await until('__knowledge.runtime.currentFile===' + JSON.stringify(meeting) + ' && document.querySelector("#preview h1")?.textContent==="十二月复盘"')
  assert.match(await fs.readFile(meeting, 'utf8'), /^# 十二月复盘\n\n日期：[\s\S]+## 议题/)
  assert.equal(await fs.readFile(previous, 'utf8'), before)
  assert.equal(await run('localStorage.getItem("inkleaf.writing.v1")'), templates)
  check('live meeting preview matches the generated title without changing the previous document or saved template')

  await command('templates')
  const custom = path.join(library, '自定义.v2.md')
  await replace(target, '目录/周报.v2.md')
  assert.equal(await run(title), '周报.v2')
  await replace(source, '~~~\n# 示例\n~~~\n\n正文')
  assert.equal(await run(title), '未设置一级标题')
  await replace(source, '# 固定标题\n\n{{title}}')
  await replace(target, '自定义.v2.md')
  assert.equal(await run(title), '固定标题')
  await click('用此模板新建')
  await until('__knowledge.runtime.currentFile===' + JSON.stringify(custom) + ' && document.querySelector("#preview h1")?.textContent==="固定标题"')
  assert.equal(await fs.readFile(custom, 'utf8'), '# 固定标题\n\n自定义.v2')
  assert.equal(await run('localStorage.getItem("inkleaf.writing.v1")'), templates)
  check('custom templates skip fenced examples, preserve literal headings, and expand multi-dot filenames without saving changes')
}
