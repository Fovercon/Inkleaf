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
  const sample = document.createElement('p')
  sample.innerHTML = '<mark><a href="#a">Link</a> <a class="internal-link">Wiki</a> <a class="internal-link broken">Missing</a></mark> <a href="#b"><mark>Title</mark></a>'
  $('#preview').append(sample)
  const card = document.createElement('div')
  card.className = 'wikilink-card'
  document.body.append(card)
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
        const mark = getComputedStyle(sample.querySelector('mark')).backgroundColor
        for (const selector of ['mark a[href]', '.internal-link', '.broken', 'a mark']) {
          check(selector, getComputedStyle(sample.querySelector(selector)).color, mark)
        }
        rows.push({
          id: [style.value, paper.value, accent.value],
          live: [document.body.dataset.style, document.body.dataset.theme, document.body.dataset.accent],
          swatches: all('.theme-swatch').map(el => [
            el.dataset.sampleTheme, paint(getComputedStyle(el, '::before').backgroundColor),
          ]),
          home: getComputedStyle($('.home-heading h2')).fontFamily,
          rule: getComputedStyle(heading).borderBottomStyle,
          radius: getComputedStyle($('#preview pre')).borderRadius,
          cardRadius: getComputedStyle(card).borderRadius,
          pairs,
        })
      }
    }
  }
  sample.remove()
  card.remove()
  return { rows, retained: heading === $('#preview h1') }
}

// Deny only preference writes. The document and other stores stay available.
function exerciseStorageFailure() {
  const $ = selector => document.querySelector(selector)
  const key = 'mdr.ui.v1'
  const persisted = () => JSON.parse(localStorage.getItem(key))
  const snapshots = []
  const save = Storage.prototype.setItem
  let blocked = false
  Storage.prototype.setItem = function (name, value) {
    if (blocked && name === key) throw new DOMException('Test storage full', 'QuotaExceededError')
    return save.call(this, name, value)
  }
  const adjust = height => {
    $('#reading-spacing').value = height
    $('#reading-spacing').dispatchEvent(new Event('input', { bubbles: true }))
  }
  const retry = $('#reading-settings .preference-save button')
  const snapshot = () => snapshots.push([
    $('#reading-settings .preference-save span').textContent,
    !retry.hidden, persisted().readingLineHeight, Number($('#preview').style.getPropertyValue('--reading-line-height')),
  ])
  try {
    $('#btn-reading-settings').click()
    adjust(2)
    snapshot()
    blocked = true
    adjust(2.2)
    snapshot()
    retry.focus()
    retry.click()
    snapshot()
    $('#reading-settings').hidePopover()
    $('#btn-settings').click()
    $('#app-settings input[value=cinnabar]').click()
    const pending = [document.body.dataset.accent, persisted().accent, !$('#app-settings .preference-save button').hidden]
    $('#app-settings').hidePopover()
    $('#btn-reading-settings').click()
    blocked = false
    retry.focus()
    retry.click()
    snapshot()
    const focused = document.activeElement.matches('#reading-settings input:checked')
    const recovered = [persisted().accent, $('#app-settings .preference-save button').hidden, focused]
    $('#reading-settings .reading-reset').click()
    $('#reading-settings').hidePopover()
    return { snapshots, pending, recovered }
  } finally {
    Storage.prototype.setItem = save
  }
}

function paperFeedback() {
  const papers = [...document.querySelectorAll('.theme-options input')]
  const values = filter => papers.filter(filter).map(p => p.value)
  return {
    active: values(p => p.ariaCurrent === 'true'),
    ticks: values(p => getComputedStyle(p.nextElementSibling, '::after').content !== 'none'),
    saved: values(p => p.checked && p.getAttribute('aria-describedby') === 'saved-paper'),
    heading: document.getElementById('active-paper').textContent,
    hint: document.getElementById('saved-paper').textContent,
  }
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
  // The home screen adds a reading-settings link to this minimum-size window.
  await open()
  await click('#follow-system')
  assert.ok(await run('(()=>{const el=document.getElementById("app-settings"); return document.querySelector("#follow-system").checked && el.scrollHeight<=el.clientHeight && el.scrollWidth<=el.clientWidth})()'),
    'The saved-paper hint and all services must fit on the 780 x 540 home screen')
  await click('#follow-system')
  await click('#app-settings .settings-close')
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

  const storage = await run('(' + exerciseStorageFailure.toString() + ')()')
  assert.deepEqual(storage.snapshots, [
    ['已自动保存', false, 2, 2], ['设置未保存', true, 2, 2.2],
    ['仍未保存', true, 2, 2.2], ['设置已保存', false, 2.2, 2.2],
  ])
  assert.deepEqual(storage.pending, ['cinnabar', 'theme', true])
  assert.deepEqual(storage.recovered, ['cinnabar', true, true])
  checks.push('failed preference writes keep live changes, both panels report the failure and retry saves the latest values')

  await open()
  const { rows, retained } = await run('(' + combinations.toString() + ')()')
  assert.ok(retained, 'Picking colors must not rebuild plain Markdown')
  assert.equal(new Set(rows.map(row => row.id.join('/'))).size, 80)
  for (const { id, live, pairs, rule, radius, cardRadius, home, swatches } of rows) {
    assert.deepEqual(live, id)
    assert.match(home, id[0] === 'classic' ? /,\s*serif$/ : /sans-serif$/)
    for (const [paper, color] of swatches) {
      const expected = rows.find(row => row.id[0] === id[0] && row.id[1] === paper && row.id[2] === id[2])
      assert.deepEqual(color, expected.pairs['accent/bg'][0], 'wrong swatch on ' + id.join('/') + ' for ' + paper)
    }
    assert.equal(rule, id[0] === 'classic' ? 'double' : 'solid')
    assert.equal(radius, id[0] === 'classic' ? '4px' : '8px')
    assert.equal(cardRadius, id[0] === 'classic' ? '5px' : '10px')
    assert.deepEqual(pairs.link[0], pairs['accent/bg'][0], 'ordinary links keep the selected accent')
    assert.notDeepEqual(pairs['.internal-link'][0], pairs['.broken'][0], 'broken links retain their muted ink')
    for (const [name, pair] of Object.entries(pairs)) {
      assert.ok(contrast(pair) >= 4.5, id.join('/') + ' ' + name + ' contrast ' + contrast(pair))
    }
  }
  checks.push('all 80 style, paper and accent combinations keep readable text, buttons, links and code colors')
  checks.push('highlighted links keep readable ink and wiki preview cards follow the reading style')
  checks.push('all 640 swatch previews match the applied accent on that paper, including opposite brightness')

  await media('light')
  await choose('classic')
  await click('#paper-texture')
  await choose('cinnabar')
  await click('#follow-system')
  const feedback = async (id, name, saved = [], hint = '') => {
    await matches(id)
    assert.deepEqual(await run('(' + paperFeedback.toString() + ')()'), {
      active: [id], ticks: [id], saved, heading: '正在使用 · ' + name, hint,
    })
  }
  await choose('light')
  await choose('midnight')
  await feedback('light', '暖白纸面', ['midnight'], '「午夜」已设为夜间主题，系统切换到深色时生效。')
  await media('dark')
  await matches('midnight')
  await choose('xuan')
  await feedback('midnight', '午夜', ['xuan'], '「宣纸」已设为日间主题，系统切换到浅色时生效。')
  await click('#follow-system')
  await feedback('midnight', '午夜')
  await choose('green')
  await feedback('green', '护眼绿')
  assert.equal(await run('document.querySelectorAll(".theme-options :checked").length'), 1)
  await click('#follow-system')
  await feedback('midnight', '午夜', ['xuan'], '「宣纸」已设为日间主题，系统切换到浅色时生效。')
  await media('light')
  await feedback('xuan', '宣纸', ['midnight'], '「午夜」已设为夜间主题，系统切换到深色时生效。')
  checks.push('one active tick follows the system, explains the saved opposite paper and preserves both choices across manual mode')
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
