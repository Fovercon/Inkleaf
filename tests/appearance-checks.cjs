const assert = require('node:assert/strict')

// Run in the actual renderer. Compositing in Chromium also covers color-mix(),
// alpha backgrounds, and the platform's resolved color scheme.
function combinations() {
  const $ = selector => document.querySelector(selector)
  const all = selector => [...document.querySelectorAll(selector)]
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const paint = color => {
    canvas.fillStyle = color
    canvas.fillRect(0, 0, 1, 1)
    return Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3))
  }
  const rows = []
  const heading = $('#preview h1')
  for (const style of all('.style-options input')) {
    style.click()
    for (const paper of all('.theme-options input')) {
      paper.click()
      for (const accent of all('.accent-options input')) {
        accent.click()
        const body = getComputedStyle(document.body)
        const ink = name => body.getPropertyValue('--' + name)
        const pairs = {}
        function check(name, fg, bg) {
          paint(body.backgroundColor)
          const backing = paint(bg)
          pairs[name] = [paint(fg), backing]
        }
        for (const surface of ['bg', 'panel', 'accent-soft']) {
          for (const key of ['text', 'text-dim', 'accent', 'control-accent-ink']) {
            check(key + '/' + surface, ink(key), ink(surface))
          }
        }
        for (const key of ['keyword','string','comment','number','title','attr']) {
          check(key, ink('hl-' + key), ink('code-bg'))
        }
        check('button', ink('on-accent'), ink('accent'))
        check('link', getComputedStyle($('#preview a')).color, ink('bg'))
        rows.push({
          id: [style.value, paper.value, accent.value],
          live: [document.body.dataset.style, document.body.dataset.theme, document.body.dataset.accent],
          rule: getComputedStyle(heading).borderBottomStyle,
          radius: getComputedStyle($('#preview pre')).borderRadius,
          pairs,
        })
      }
    }
  }
  return { rows, retained: heading === $('#preview h1') }
}

module.exports = async ({ run, click, until, restart, contrast, checks, contents }) => {
  const open = () => click('#btn-settings')
  const choose = value => click('#app-settings input[value="' + value + '"]')
  const media = async scheme => {
    const debug = contents().debugger
    if (!debug.isAttached()) debug.attach('1.3')
    await debug.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
  }
  const matches = id => until('document.body.dataset.theme===' + JSON.stringify(id))
  await click('#home-recent .home-recent-item')
  await until('!!document.querySelector("#preview h1") && !!document.querySelector("#preview pre")')
  await click('#btn-layout-menu')
  await click('[data-layout-mode=reading]')
  await until('getComputedStyle(document.querySelector("#preview")).paddingTop==="48px"')
  const line = 'getComputedStyle(document.querySelector("#preview-pane > .pane-heading")).borderBottomColor'
  await until(line + '==="rgba(0, 0, 0, 0)"')
  await run('__layout.previewScroll.scrollTop=300')
  await until('document.querySelector("#preview-pane.scrolled") && ' + line + '!=="rgba(0, 0, 0, 0)"')
  await run('__layout.previewScroll.scrollTop=0')
  await until(line + '==="rgba(0, 0, 0, 0)"')
  checks.push('single-pane reading adds opening space and reveals the hairline only after scrolling')

  await open()
  const { rows, retained } = await run('(' + combinations.toString() + ')()')
  assert.ok(retained, 'Picking colors must not rebuild plain Markdown')
  assert.equal(new Set(rows.map(row => row.id.join('/'))).size, 80)
  for (const { id, live, pairs, rule, radius } of rows) {
    assert.deepEqual(live, id)
    assert.equal(rule, id[0] === 'classic' ? 'double' : 'solid')
    assert.equal(radius, id[0] === 'classic' ? '4px' : '8px')
    for (const [name, pair] of Object.entries(pairs)) {
      assert.ok(contrast(pair) >= 4.5, id.join('/') + ' ' + name + ' contrast ' + contrast(pair))
    }
  }
  checks.push('all 80 style, paper and accent combinations keep readable text, buttons, links and code colors')

  await media('light')
  await choose('classic')
  await click('#paper-texture')
  await choose('cinnabar')
  await click('#follow-system')
  await choose('xuan')
  await choose('inkstone')
  await matches('xuan')
  assert.ok(await run('document.querySelectorAll(".theme-options :checked").length===2 && document.getElementById("app-settings").scrollHeight<=document.getElementById("app-settings").clientHeight'))
  await media('dark')
  await matches('inkstone')
  await until('__layout.editor.dark')
  await choose('modern')
  assert.ok(await run('document.getElementById("paper-texture").disabled && getComputedStyle(document.querySelector("#preview-pane")).backgroundImage==="none"'))
  await choose('classic')
  assert.ok(await run('getComputedStyle(document.querySelector("#preview-pane")).backgroundImage.includes("feTurbulence")'))
  await restart()
  await media('light')
  await matches('xuan')
  await media('dark')
  await matches('inkstone')
  assert.deepEqual(await run('[document.body.dataset.style,document.body.dataset.accent,document.body.dataset.texture]'), ['classic','cinnabar','on'])
  contents().send('menu','theme-green')
  await matches('green')
  await media('light')
  await open()
  assert.ok(await run('!document.getElementById("follow-system").checked && document.querySelector(".theme-options :checked").value==="green"'))
  await click('#follow-system')
  await matches('xuan')
  checks.push('paired day and night papers, remembered texture and accent survive restart and fixed-paper overrides')

  await run('localStorage.setItem("mdr.ui.v1", JSON.stringify({theme:"xuan",readingFont:"sans",readingWidth:960,dayTheme:"dark",nightTheme:"auto",accent:"red",paperTexture:"yes"}))')
  await restart()
  await until('!!window.__layout')
  assert.deepEqual(await run('(()=>{const s=__layout.getState();return [s.theme,s.readingStyle,s.readingFont,s.readingWidth,s.dayTheme,s.nightTheme,s.accent,s.paperTexture]})()'),
    ['xuan','classic','sans',960,'light','dark','theme',false])
  assert.match(await run('getComputedStyle(__layout.preview).fontFamily'), /sans-serif$/)
  checks.push('legacy Xuan migrates to classic without overriding explicit font or width, invalid choices fall back safely')
}
