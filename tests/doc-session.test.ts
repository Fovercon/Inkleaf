import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EditorState, Text } from '@codemirror/state'
import { history, undoDepth } from '@codemirror/commands'
import { foldable, foldedRanges, foldEffect } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import { TabManager } from '../src/renderer/src/docSession'
import { tabLabels } from '../src/renderer/src/tabLabels'
import { EditorPane } from '../src/renderer/src/editor'
import { frontmatterFold, frontmatterRange } from '../src/renderer/src/frontmatterFold'

const paths = Array.from({ length: 12 }, (_, index) => `/library/F${index}.md`)

test('tab directories use the shortest unique suffix and distinguish a folder named 根目录', () => {
  const paths = ['/a.md', '/根目录/a.md', '/项目/北/资料/a.md', '/项目/南/资料/a.md', '/资料/a.md', '/南/b.md']
  const expected = ['根目录', './根目录', '北/资料', '南/资料', '资料', '']
  assert.deepEqual(tabLabels(paths, '/').map(t => t.hint), expected)
  assert.deepEqual(tabLabels(paths.map(p => '/书库' + p), '/书库/').map(t => t.hint), expected)
})

test('long tab directories keep both the group and the late difference after clipping and reordering', () => {
  const common = '出行计划原始底稿与沿途风光整理归档第'
  const dirs = ['2026北区', '2026南区'].flatMap(area =>
    ['春', '秋'].flatMap(season => ['甲', '乙'].map(section => area + season + common + section + '/资料')))
  const paths = dirs.map(dir => '/library/' + dir + '/a.md')
  const labels = tabLabels(paths, '/library')
  assert.deepEqual(labels.map(t => t.directory), dirs)
  assert.equal(new Set(labels.map(t => t.hint)).size, paths.length)
  assert.deepEqual(tabLabels(paths.toReversed(), '/library').map(t => t.hint), labels.toReversed().map(t => t.hint))
})

test('closing a background tab preserves the actual active session', () => {
  const tabs = new TabManager()
  tabs.restorePaths(['/A.md', '/B.md', '/C.md'], 2)
  assert.equal(tabs.close(0)?.path, '/C.md')
  assert.equal(tabs.activeIndex, 1)
  assert.equal(tabs.close(1)?.path, '/B.md')
  assert.equal(tabs.activePath, '/B.md')
})

test('default replacement at the twelve-tab limit replaces only the active tab', () => {
  const tabs = new TabManager()
  tabs.restorePaths(paths, 5)
  tabs.activate('/library/NEW.md')
  assert.equal(tabs.count, 12)
  assert.deepEqual(paths.filter(path => !tabs.paths().includes(path)), ['/library/F5.md'])
})

test('new tabs evict only a clean inactive session and correctly shift the active index', () => {
  const tabs = new TabManager()
  tabs.restorePaths(paths, 5)
  tabs.get(0)!.dirty = true
  tabs.activate('/library/NEW.md', { newTab: true })
  assert.equal(tabs.count, 12)
  assert.ok(tabs.paths().includes('/library/F0.md'))
  assert.ok(tabs.paths().includes('/library/F5.md'))
  assert.equal(tabs.activePath, '/library/NEW.md')
  assert.deepEqual(paths.filter(path => !tabs.paths().includes(path)), ['/library/F1.md'])
})

test('dirty buffers cannot be evicted, replaced, closed, or duplicated', () => {
  const tabs = new TabManager()
  tabs.restorePaths(paths, 5)
  for (const session of tabs.all()) session.dirty = true
  assert.throws(() => tabs.activate('/NEW.md', { newTab: true }), /上限/)
  assert.throws(() => tabs.activate('/NEW.md'), /保存/)
  assert.throws(() => tabs.close(), /保存/)
  assert.deepEqual(tabs.paths(), paths)
  tabs.activate(paths[5], { newTab: true })
  assert.equal(tabs.count, 12)
  assert.equal(tabs.activePath, paths[5])
})

test('folder rename and delete migrate or remove every matching tab without matching siblings', () => {
  const tabs = new TabManager()
  tabs.restorePaths(['/book/A.md', '/book/sub/B.md', '/book-other/C.md'], 1)
  tabs.rename('/book', '/renamed', true)
  assert.deepEqual(tabs.paths(), ['/renamed/A.md', '/renamed/sub/B.md', '/book-other/C.md'])
  assert.equal(tabs.activePath, '/renamed/sub/B.md')
  assert.equal(tabs.removePath('/renamed', true)?.path, '/book-other/C.md')
  assert.deepEqual(tabs.paths(), ['/book-other/C.md'])
})

test('external removal of a folder retains dirty tabs and drops its clean tabs together', () => {
  const tabs = new TabManager()
  tabs.restorePaths(['/library/x/first.md', '/library/x/second.md', '/library/y.md'], 0)
  tabs.capturePath('/library/x/first.md', { doc: 'keep me' }, 0, true)
  const remaining = tabs.removePath('/library/x', true, true)
  assert.equal(remaining?.path, '/library/x/first.md')
  assert.deepEqual(remaining?.editorJSON, { doc: 'keep me' })
  assert.deepEqual(tabs.paths(), ['/library/x/first.md', '/library/y.md'])
})

test('external invalidation drops clean snapshots while preserving unsaved buffers', () => {
  const tabs = new TabManager()
  tabs.restorePaths(['/A.md', '/B.md'], 0)
  tabs.capturePath('/A.md', { doc: 'clean' }, 10, false)
  tabs.capturePath('/B.md', { doc: 'unsaved' }, 20, true)
  tabs.invalidate('/A.md'); tabs.invalidate('/B.md')
  assert.equal(tabs.get(0)!.editorJSON, null)
  assert.deepEqual(tabs.get(1)!.editorJSON, { doc: 'unsaved' })
  assert.equal(tabs.get(1)!.dirty, true)
  assert.equal(tabs.get(1)!.stale, true)
})

test('restored paths are unique, bounded, and keep the requested active file', () => {
  const tabs = new TabManager()
  const restore = Array.from({ length: 20 }, (_, index) => `/F${index}.md`)
  tabs.restorePaths([...restore, restore[0]], 19)
  assert.equal(tabs.count, 12)
  assert.equal(tabs.activePath, '/F19.md')
})

function fakeEditor(doc = 'original') {
  const editor = new EditorPane()
  const view = {
    state: EditorState.create({ doc, extensions: [history()] }),
    setState(state: EditorState) { this.state = state },
  }
  editor.view = view as unknown as EditorView
  editor.setPath('/A.md')
  return { editor, view }
}

test('editor state round-trip preserves undo history and a fresh document starts with none', () => {
  const { editor, view } = fakeEditor()
  view.state = view.state.update({ changes: { from: view.state.doc.length, insert: ' edit' } }).state
  assert.equal(undoDepth(view.state), 1)
  const snapshot = editor.exportState()
  editor.loadState(snapshot)
  assert.equal(undoDepth(view.state), 1)
  assert.equal(editor.getContent(), 'original edit')
  editor.openFile('/B.md', 'B content')
  assert.equal(undoDepth(view.state), 0)
  assert.equal(editor.getContent(), 'B content')
})

test('a corrupt serialized state does not erase the existing document', () => {
  const { editor } = fakeEditor()
  assert.throws(() => editor.loadState({ doc: 'bad', selection: { ranges: [{ anchor: -1 }] } }))
  assert.equal(editor.getContent(), 'original')
})

test('only complete YAML property mappings at the start of a document get a metadata fold', () => {
  const { editor, view } = fakeEditor()
  const firstFold = () => foldable(view.state, 0, view.state.doc.line(1).to)
  for (const source of [
    '---\n正文\n---', '---\ntitle: incomplete\n', '---\ntitle: [bad\n---',
    '---\n---', '正文\n---\ntitle: later\n---', '---js\nconsole.log(1)\n---',
  ]) {
    editor.openFile('/A.md', source)
    assert.equal(frontmatterRange(view.state), null, source)
  }
  const source = '\uFEFF---yaml\ntitle: 纸上\n...\n正文'
  editor.openFile('/A.md', source)
  const range = firstFold()
  assert.deepEqual(range, { from: source.indexOf('\n'), to: source.lastIndexOf('\n') })
  view.state = view.state.update({ effects: foldEffect.of(range!) }).state
  view.state = view.state.update({ changes: { from: source.length, insert: '。' } }).state
  assert.equal(foldedRanges(view.state).size, 1)
  const folded = view.state
  view.state = folded.update({ selection: { anchor: source.indexOf('纸上') } }).state
  assert.equal(foldedRanges(view.state).size, 0)
  view.state = folded.update({ changes: { from: 0, insert: '前言\n' } }).state
  assert.equal(frontmatterRange(view.state), null)
  assert.equal(foldedRanges(view.state).size, 0)
})

test('body edits skip previously scanned lines while incomplete or invalid YAML can still be repaired', t => {
  const source = '---\ntitle: 纸上\n--\n' + '正文\n'.repeat(4000)
  let state = EditorState.create({ doc: source, extensions: frontmatterFold })
  const scan = t.mock.method(Text.prototype, 'iterLines')
  state = state.update({ changes: { from: state.doc.length, insert: '更多内容' } }).state
  assert.deepEqual(scan.mock.calls.map(call => call.arguments), [[state.doc.lines, state.doc.lines + 1]])
  assert.equal(frontmatterRange(state), null)
  state = state.update({ changes: { from: state.doc.line(3).to, insert: '-' } }).state
  assert.deepEqual(frontmatterRange(state), { from: 3, to: state.doc.line(3).to })

  const title = source.indexOf('纸上')
  state = state.update({ changes: { from: title, insert: '[' } }).state
  assert.equal(frontmatterRange(state), null)
  scan.mock.resetCalls()
  state = state.update({ changes: { from: state.doc.length, insert: '。' } }).state
  assert.equal(scan.mock.callCount(), 0)
  state = state.update({ changes: { from: title, to: title + 1 } }).state
  assert.deepEqual(frontmatterRange(state), { from: 3, to: state.doc.line(3).to })
  const split = state.doc.line(3).from + 1
  state = state.update({ changes: { from: split, insert: '\n' } }).state
  assert.equal(frontmatterRange(state), null)
  state = state.update({ changes: { from: split, to: split + 1 } }).state
  assert.deepEqual(frontmatterRange(state), { from: 3, to: state.doc.line(3).to })
})

function installWindow(writeFile: (path: string, content: string) => Promise<void>) {
  const globals = globalThis as unknown as { window?: unknown }
  const previous = globals.window
  globals.window = { mdr: { writeFile }, setTimeout, clearTimeout }
  return () => { globals.window = previous }
}

test('concurrent saves are serialized and edits made during a write are flushed before clearing dirty', async t => {
  const { editor, view } = fakeEditor()
  editor.setDirty(true)
  let complete!: () => void
  const gate = new Promise<void>(resolve => { complete = resolve })
  const writes: string[] = []
  t.after(installWindow(async (_path, text) => { writes.push(text); if (writes.length === 1) await gate }))
  const first = editor.saveNow()
  view.state = view.state.update({ changes: { from: view.state.doc.length, insert: ' later' } }).state
  assert.equal(editor.saveNow(), first)
  assert.equal(editor.isDirty(), true)
  complete()
  await first
  assert.deepEqual(writes, ['original', 'original later'])
  assert.equal(editor.isDirty(), false)
  assert.equal(editor.currentPath, '/A.md')
})

test('failed writes keep the dirty document and allow a later successful retry', async t => {
  const { editor } = fakeEditor('unsaved content')
  editor.setDirty(true)
  let fail = true
  t.after(installWindow(async () => { if (fail) throw new Error('disk full') }))
  await assert.rejects(editor.saveNow(), /disk full/)
  assert.equal(editor.isDirty(), true)
  assert.equal(editor.getContent(), 'unsaved content')
  fail = false
  await editor.saveNow()
  assert.equal(editor.isDirty(), false)
})
