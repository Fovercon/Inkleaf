const assert = require('node:assert/strict')
const fs = require('node:fs/promises')

module.exports = async ({ run, ready, click, command, key, until, files, text, check, requests, window }) => {
  const apply = 'document.querySelector(".batch-apply")'
  const scope = () => run(apply + '.textContent')
  const read = () => Promise.all(files.map(file => fs.readFile(file, 'utf8')))
  const toggle = name => run('document.querySelector(\'.batch-preview input[aria-label$="' + name + '.md"]\').click()')
  async function preview() {
    await click('预览替换')
    await ready()
  }
  async function open() {
    await command('advanced-search')
    await click('替换')
    await run(`document.querySelector('input[aria-label="搜索内容"]').value='水位线'
      document.querySelector('input[aria-label="替换为"]').value='水痕'`)
    await preview()
  }
  requests.length = 0
  await open()
  assert.equal(await scope(), '替换 4 个文件中的 4 处')
  const visible = `(() => {
    const box = document.querySelector('.batch-preview'), first = box.querySelector('details')
    const before = first.querySelector('.removed'), after = first.querySelector('.added')
    const body = document.querySelector('.tool-body').getBoundingClientRect()
    return first.open && box.querySelectorAll('details[open]').length === 1 && box.querySelectorAll('pre').length === 1 &&
      before.textContent.includes('水位线') && after.textContent.includes('水痕') &&
      before.getBoundingClientRect().top >= body.top && after.getBoundingClientRect().bottom <= body.bottom
  })()`
  assert.ok(await run(visible))
  window.setSize(780, 540)
  await until('innerWidth <= 780 && ' + visible)
  window.setSize(1280, 900)
  await toggle('Alpha')
  assert.equal(await scope(), '替换 3 个文件中的 3 处')
  await run(`document.querySelectorAll('.batch-preview summary')[1].click()`)
  await until(`document.querySelectorAll('.batch-preview .tool-diff').length===2`)
  assert.equal(await scope(), '替换 3 个文件中的 3 处')
  await click('取消全选')
  assert.ok(await run(apply + '.disabled'))
  assert.equal(await scope(), '替换 0 个文件中的 0 处')
  await run(apply + '.click()')
  await click('全选')
  assert.equal(await scope(), '替换 4 个文件中的 4 处')
  key('Escape')
  await until('!document.querySelector("dialog[open]")')
  assert.deepEqual(requests, ['knowledge:preview'])
  assert.deepEqual(await read(), files.map(() => text))
  check('first diff visible immediately, opening another diff preserves scope, clear-all disables apply and Escape writes nothing')

  window.setSize(820, 620)
  await open()
  assert.ok(await run(`(() => {
    const r = ${apply}.getBoundingClientRect(), body = document.querySelector('.tool-body')
    const diff = document.querySelector('.batch-preview .added').getBoundingClientRect()
    return r.right <= innerWidth && r.bottom <= innerHeight && diff.bottom <= body.getBoundingClientRect().bottom &&
      diff.top >= body.getBoundingClientRect().top && body.scrollWidth <= body.clientWidth
  })()`))
  const invalid = async () => assert.ok(await run('!document.querySelector(".batch-apply, .batch-preview")'))
  await click('筛选')
  for (const name of ['替换为', '路径包含', '搜索内容']) {
    await run(`(() => {
      const field = document.querySelector('input[aria-label="${name}"]')
      field.value += 'x'; field.dispatchEvent(new Event('input',{bubbles:true}))
      field.value = field.value.slice(0,-1)
    })()`)
    await invalid()
    await preview()
  }
  await run('document.querySelector("input[aria-label=区分大小写]").click()')
  await invalid()
  await preview()
  await click('搜索'); await ready(); await invalid()
  await run(`document.querySelector('input[aria-label="替换为"]').value='水位线'`)
  await preview()
  assert.ok(await run(apply + '.disabled && document.querySelector(".batch-preview").textContent.includes("没有需要修改")'))
  await click('关闭')
  assert.equal(requests.includes('knowledge:apply'), false)
  assert.deepEqual(await read(), files.map(() => text))
  check('narrow preview remains visible, editing criteria or searching invalidates apply, and a no-op preview and close leave all files unchanged')

  window.setSize(1280, 900)
  const two = text + '另一条水位线。\n'
  await fs.writeFile(files[1], two)
  requests.length = 0
  await open()
  assert.equal(await scope(), '替换 4 个文件中的 5 处')
  await toggle('Beta')
  assert.equal(await scope(), '替换 3 个文件中的 3 处')
  await toggle('Beta')
  await toggle('Alpha')
  await toggle('Delta')
  assert.equal(await scope(), '替换 2 个文件中的 3 处')
  await click('替换 2 个文件中的 3 处'); await ready()
  assert.ok(await run('!document.querySelector(".batch-apply")'))
  assert.deepEqual(requests, ['knowledge:preview', 'knowledge:apply'])
  assert.deepEqual(await read(), [text, two.replaceAll('水位线','水痕'), text.replace('水位线','水痕'), text])
  await click('关闭')
  check('selection totals include repeated hits and applying changes only the two selected copies, exactly once')
}
