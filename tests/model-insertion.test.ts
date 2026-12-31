import test from 'node:test'
import assert from 'node:assert/strict'
import type { DocumentToolsContext } from '../src/renderer/src/documentTools'
import { applyModelResult, canInsertAfterParagraph, type ModelSelection } from '../src/renderer/src/modelSelection'

function select(expected: string, text: string, from = expected.indexOf(text)): ModelSelection {
  assert.ok(from >= 0)
  return { pane: 'editor', path: 'note.md', expected, from, to: from + text.length, text, applicable: true, rect: { left: 0, top: 0, bottom: 0 } }
}

function documentFor(source: string, path = 'note.md') {
  const writes: string[] = []
  const ctx = {
    path: () => path, content: () => source,
    async edit(file: string, expected: string, next: string) {
      assert.equal(file, path)
      assert.equal(expected, source)
      writes.push(next)
    },
  } as DocumentToolsContext
  return { ctx, writes }
}

const paragraph = '十二月的最后一个周末，我从北岸码头出发。'
test('insert after the entire paragraph, keeping punctuation and the next paragraph intact', async () => {
  const source = paragraph + '\n\n下一段。'
  for (const text of ['最后一个周末', '出发。', paragraph, paragraph + '\n']) {
    const { ctx, writes } = documentFor(source)
    await applyModelResult(ctx, select(source, text), '这是解释。', false)
    assert.deepEqual(writes, [paragraph + '\n\n这是解释。\n\n下一段。'])
  }
})

test('use the last source line of a soft-wrapped paragraph, preserving CRLF, indentation and neighbouring blocks', async () => {
  const header = '\uFEFF---\r\ntitle: 旅程\r\n---\r\n'
  const body = '🚢 十二月的最后一个周末，  \r\n我从北岸码头出发。\r\n这是同一段。'
  const answer = '说明。\n\n- 一\n  - 二\n\n```js\n  foo()\n```'
  for (const tail of ['', '\r\n', '\r\n\r\n下段。', '\r\n \r\n\r\n下段。', '\r\n# 标题', '\r\n- 列表', '\r\n```txt\r\n原文\r\n```']) {
    const source = header + body + tail, selected = select(source, '周末，  \r\n我从')
    assert.equal(canInsertAfterParagraph(selected), true)
    const { ctx, writes } = documentFor(source)
    await applyModelResult(ctx, selected, '\n' + answer + '\n\n', false)
    const gap = /^\r\n\S/.test(tail) ? '\r\n' : ''
    assert.deepEqual(writes, [header + body + '\r\n\r\n' + answer.replaceAll('\n', '\r\n') + gap + tail])
  }
})

test('reject non-prose and multi-block selections before any document transaction', async () => {
  for (const source of [
    '\uFEFF- 样例', '- 父项\n  - 样例', '1. 样例', '- [x] 样例', '- 列表\n\n  样例', '> 样例', '> 引用\n样例',
    '| 标题 |\n| --- |\n| 样例 |', '项目 | 备注\n--- | ---\n样例 | 注释',
    '```md\n样例\n```', '~~~\n样例', '    样例', '<div>\n样例\n</div>', '<!-- 样例 -->',
    '$$\n样例\n$$', '[^1]: 样例', '术语\n: 样例', '# 样例', '样例\n---', '[样例]: /url',
    '---\ntitle: 样例\n---\n正文', '---\ntitle: 样例', '---json\n样例\n---',
  ]) {
    const selected = select(source, '样例'), { ctx, writes } = documentFor(source)
    assert.equal(canInsertAfterParagraph(selected), false, source)
    await assert.rejects(applyModelResult(ctx, selected, '说明。', false), /复制/, source)
    assert.deepEqual(writes, [])
  }
  for (const source of ['第一段。\n\n第二段。', '段落\n# 标题', '[TOC]', ' \n ']) {
    assert.equal(canInsertAfterParagraph(select(source, source)), false)
  }
})

test('check source identity, preview paragraph location, and the current document again at click time', async () => {
  const source = '首段。\n\n' + paragraph
  const selected = select(source, '周末')
  const preview = { ...selected, pane: 'preview' as const, previewLine: 3 }
  assert.equal(canInsertAfterParagraph(preview), true)
  assert.equal(canInsertAfterParagraph({ ...preview, expected: source + '又一个周末' }), false)
  const current = documentFor(source)
  await applyModelResult(current.ctx, preview, '说明。', false)
  assert.deepEqual(current.writes, [source + '\n\n说明。'])
  for (const unsafe of [
    { ...preview, previewLine: undefined }, { ...preview, previewLine: 1 },
    { ...selected, applicable: false }, { ...selected, from: selected.from - 1 },
    { ...selected, to: source.length + 1 }, { ...selected, text: '不匹配' },
  ]) {
    const { ctx, writes } = documentFor(source)
    assert.equal(canInsertAfterParagraph(unsafe), false)
    await assert.rejects(applyModelResult(ctx, unsafe, '说明。', false), /复制/)
    assert.deepEqual(writes, [])
  }
  for (const { ctx, writes } of [documentFor(source + '已修改'), documentFor(source, 'other.md')]) {
    await assert.rejects(applyModelResult(ctx, selected, '说明。', false), /文档已变化/)
    assert.deepEqual(writes, [])
  }
})

test('reject replies that would consume source blocks or turn the source into a definition list', async () => {
  const source = paragraph + '\n\n- 原列表'
  const selected = select(source, '周末')
  for (const answer of ['  \n ', '```ts\n未闭合', '<!-- 未闭合', '- 另一列表项', ': 定义']) {
    const { ctx, writes } = documentFor(source)
    await assert.rejects(applyModelResult(ctx, selected, answer, false), /复制|为空/, answer)
    assert.deepEqual(writes, [])
  }
})

test('translation still replaces only the selected range inside a list, preserving CRLF', async () => {
  const source = '- 旅行计划，出发。\r\n- 下一项。'
  const selected = select(source, '旅行计划'), { ctx, writes } = documentFor(source)
  assert.equal(canInsertAfterParagraph(selected), false)
  await applyModelResult(ctx, selected, 'Travel\n  plan', true)
  assert.deepEqual(writes, ['- Travel\r\n  plan，出发。\r\n- 下一项。'])
})
