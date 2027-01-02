import test from 'node:test'
import assert from 'node:assert/strict'
import { chatChapter } from '../src/renderer/src/chatChapter'

test('use the nearest heading and include its children up to the next sibling or ancestor', () => {
  const intro = '前言\n\n'
  const first = '# 第一章\n引言\n'
  const child = '## 第一节\n正文\n### 细节\n子段\n\n'
  const sibling = '## 第二节\n临近结尾\n'
  const next = '# 第二章\n末段'
  const source = intro + first + child + sibling + next
  assert.equal(chatChapter(source, 2), undefined)
  assert.deepEqual(chatChapter(source, 3), { text: first + child + sibling, startLine: 3, endLine: 11 })
  assert.deepEqual(chatChapter(source, 6), { text: child, startLine: 5, endLine: 9 })
  assert.deepEqual(chatChapter(source, 9), { text: '### 细节\n子段\n\n', startLine: 7, endLine: 9 })
  assert.deepEqual(chatChapter(source, 10), { text: sibling, startLine: 10, endLine: 11 })
  assert.deepEqual(chatChapter(source, 13), { text: next, startLine: 12, endLine: 13 })
})

test('map Setext headings to original source lines, excluding YAML and preserving CRLF', () => {
  const header = '\uFEFF---\r\n# 属性注释\r\ntitle: 示例\r\n---\r\n'
  const text = '第一节\r\n---\r\n原文  \r\n🚢\r\n'
  const source = header + text + '## 下一节\r\n'
  assert.equal(chatChapter(source, 2), undefined)
  for (const line of [5, 6, 8]) assert.deepEqual(chatChapter(source, line), { text, startLine: 5, endLine: 8 })
  for (const line of [9, 10]) assert.deepEqual(chatChapter(source, line), { text: '## 下一节\r\n', startLine: 9, endLine: 9 })
  assert.equal(chatChapter(source, 11), undefined)
})

test('ignore apparent headings inside comments, fences, math, lists and nested blocks', () => {
  for (const body of [
    '<!--\n# 隐藏\n-->', '~~~md\n# 示例\n~~~', '    # 代码', '$$\n# 公式\n$$',
    '> # 引用', '- # 项目', '[^1]: # 脚注', '术语\n: # 定义', '<div>\n# 标签\n</div>',
  ]) {
    const lines = ['## 标题', '', body, '', '结尾', ''].join('\n')
    const endLine = lines.split('\n').length - 1
    const expected = { text: lines, startLine: 1, endLine }
    for (const line of [1, endLine]) assert.deepEqual(chatChapter(lines + '# 下章', line), expected, body)
  }
})

test('do not improvise a chapter for invalid positions, missing headings or ambiguous metadata', () => {
  for (const line of [-1, 0, 1.5, NaN, 3]) assert.equal(chatChapter('# 标题\n正文', line), undefined)
  for (const source of ['普通文本', '无标题\n正文', '---\n# 未闭合', '---json\n# 不支持的元数据\n---', '    # 缩进']) {
    assert.equal(chatChapter(source, 1), undefined)
  }
  assert.equal(chatChapter('---\n# 未闭合', 2), undefined)
})

test('a section in a long document is exact and never silently truncated', () => {
  const long = '# 长章\n' + '甲'.repeat(21000) + '\n'
  const target = '# 短章\n**乙**\n'
  const source = long + target + '# 尾章\n' + '丙'.repeat(21000)
  assert.deepEqual(chatChapter(source, 2), { text: long, startLine: 1, endLine: 2 })
  assert.deepEqual(chatChapter(source, 4), { text: target, startLine: 3, endLine: 4 })
})
