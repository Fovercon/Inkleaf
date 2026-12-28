const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

module.exports = async function checkDiagramThemes({ run, until, edit, theme, input, temporary, check }) {
  const scheme = async value => {
    await input.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] })
    await until('document.body.dataset.theme===' + JSON.stringify(value))
  }
  const graph = name => '```mermaid\nflowchart LR\n' + name + ' --> End\n```'
  const colors = '[...document.querySelectorAll("#preview .mermaid-block .node rect.label-container")].map(node=>getComputedStyle(node).fill)'
  const ids = '[...document.querySelectorAll("#preview .mermaid-block svg")].map(node=>node.id)'
  try {
    await theme('auto')
    await scheme('light')
    await edit([
      '选中这段正文',
      '<details><summary>附注</summary>保留展开状态</details>',
      '```\n' + '0123456789'.repeat(60) + '\n```',
      graph('First'), graph('Second'),
      '```plantuml\n@startuml\nAlice -> Bob: keep\n@enduml\n```',
    ].join('\n\n'))
    await until(colors + '.length===4 && !!document.querySelector("#preview .code-diagram svg")')
    const light = await run(colors)
    const retained = `[...window.__readingNodes.map(el=>el.isConnected), getSelection().toString(),
      document.querySelector("#preview details").open, document.querySelector("#preview .ink-code-block pre").scrollLeft]`
    await run(`(() => {
      const find = selector => document.querySelector('#preview ' + selector)
      window.__readingNodes = [find('p'), find('.code-diagram svg'), find('.mermaid-block')]
      find('details').open = true
      find('.ink-code-block pre').scrollLeft = 185
      getSelection().selectAllChildren(find('p'))
    })()`)
    const before = [true, true, true, '选中这段正文', true, 185]
    assert.deepEqual(await run(retained), before)
    await scheme('dark')
    await until(colors + '.every(fill=>fill!==' + JSON.stringify(light[0]) + ') && ' + colors + '.length===4')
    const dark = await run(colors)
    assert.deepEqual(await run(retained), before)
    await scheme('light')
    await until(colors + '.every(fill=>fill===' + JSON.stringify(light[0]) + ') && ' + colors + '.length===4')
    assert.deepEqual(await run(retained), before)
    check('system light and dark replace only Mermaid drawings, preserving selection, open details, wide code and other diagrams')

    // Start the export in the same turn as the changes, before repaint callbacks run.
    const target = path.join(temporary, 'switched.html')
    await run(`(() => {
      for (const id of ['dark','light','inkstone']) {
        document.dispatchEvent(new CustomEvent('mdr-test-command', {detail:{id:'theme-'+id}}))
      }
      return __features.exportTo('html', ${JSON.stringify(target)})
    })()`)
    assert.deepEqual(await run(colors), dark)
    const html = await fs.readFile(target, 'utf8')
    assert.match(html, /<body data-theme="inkstone"/)
    for (const id of await run(ids)) assert.ok(html.includes('id="' + id + '"'))
    check('immediate export waits for both diagrams in the last selected palette')

    await edit(graph('First') + '\n\n```mermaid\nunknown diagram syntax\n```')
    await until('!!document.querySelector("#preview .mermaid-error pre")')
    await run("window.__failedSource = document.querySelector('#preview .mermaid-error pre'); void 0")
    await theme('light')
    await until(colors + '[0]===' + JSON.stringify(light[0]))
    assert.ok(await run('window.__failedSource.isConnected'))
    assert.deepEqual(await run('[...document.querySelectorAll("#preview .mermaid-error pre")].map(node=>node.textContent.trim())'), ['unknown diagram syntax'])
    check('invalid Mermaid keeps one source fallback after a theme switch')
  } finally {
    await run('delete window.__readingNodes; delete window.__failedSource; getSelection().removeAllRanges()')
    await theme('light')
    await input.sendCommand('Emulation.setEmulatedMedia', { features: [] })
  }
}
