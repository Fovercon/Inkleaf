import MarkdownIt from 'markdown-it'
import katexPlugin from '@vscode/markdown-it-katex'
import footnotePlugin from 'markdown-it-footnote'
import deflistPlugin from 'markdown-it-deflist'
import { frontmatter, newline } from '../../shared/markdown-tools'
import type { DocumentToolsContext } from './documentTools'
import type { SourcePane } from './chatWorkspace'

export interface ModelSelection {
  pane: SourcePane
  previewLine?: number
  path: string; expected: string; text: string; from: number; to: number; applicable: boolean
  rect: { left: number; bottom: number; top: number }
}
export function captureModelSelection(ctx: DocumentToolsContext, editorOnly = false, allowEditor = true): ModelSelection | undefined {
  const path = ctx.path(); if (!path) return
  const native = window.getSelection(), preview = document.getElementById('preview')
  if (!editorOnly && native?.rangeCount && !native.isCollapsed && preview?.contains(native.anchorNode) && preview.contains(native.focusNode)) {
    const text = native.toString().trim(); if (!text) return
    const expected = ctx.content()
    const from = expected.indexOf(text), rect = native.getRangeAt(0).getBoundingClientRect()
    const paragraph = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest('p[data-source-line]')
    const start = paragraph(native.anchorNode)
    const previewLine = start && start === paragraph(native.focusNode) ? Number(start.getAttribute('data-source-line')) : undefined
    return { pane: 'preview', previewLine, path, expected, text, from, to: from + text.length, applicable: from >= 0 && expected.indexOf(text, from + 1) < 0, rect }
  }
  if (!allowEditor || !document.getElementById('editor-pane')?.getClientRects().length) return
  const { from, to } = ctx.selection()
  if (from === to) return
  const expected = ctx.content(), text = expected.slice(from, to)
  if (!text.trim()) return
  const rect = ctx.selectionRect?.() ?? document.getElementById('editor-pane')!.getBoundingClientRect()
  return { pane: 'editor', path, expected, text, from, to, applicable: true, rect }
}
export function placeSelectionSurface(node: HTMLElement, rect: ModelSelection['rect']) {
  const margin = 12, box = node.getBoundingClientRect()
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - box.width - margin))
  const below = rect.bottom + 8
  node.style.left = `${left}px`
  node.style.top = `${Math.max(margin, Math.min(below + box.height <= window.innerHeight - margin ? below : rect.top - box.height - 8, window.innerHeight - box.height - margin))}px`
}

// Use preview block rules without rendering inline content or running document plugins.
const blocks = new MarkdownIt({ html: true }).use(katexPlugin as never).use(footnotePlugin as never).use(deflistPlugin as never)
blocks.core.ruler.enableOnly(['normalize', 'block'])

function paragraphEnd(selected: ModelSelection): number | undefined {
  const { expected, from, to, text } = selected
  if (!selected.applicable || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > expected.length) return
  if (!text.trim() || expected.slice(from, to) !== text) return
  // Selecting a whole paragraph may include its line ending.
  const selectionEnd = from + text.trimEnd().length
  try {
    const fm = frontmatter(expected)
    if (from < fm.end || /\r(?!\n)/.test(expected)) return
    const starts = [fm.end]
    for (let i = fm.end; i < expected.length; i++) if (expected[i] === '\n') starts.push(i + 1)
    for (const token of blocks.parse(fm.body.replace(/^\uFEFF/, ''), {})) {
      if (token.type !== 'paragraph_open' || token.level !== 0 || !token.map) continue
      const [first, after] = token.map
      const start = starts[first], next = starts[after]
      if (from < start) return
      const end = next === undefined ? expected.length : next - (expected[next - 2] === '\r' ? 2 : 1)
      if (selectionEnd > end) continue
      if (expected.slice(start, end).trim() === '[TOC]') return
      // A rendered phrase may occur literally in a different paragraph of the source.
      if (selected.pane === 'preview') {
        if (selected.previewLine !== expected.slice(0, start).split('\n').length) return
        if (expected.indexOf(text) !== from || expected.indexOf(text, from + 1) >= 0) return
      }
      return end
    }
  } catch { /* An uncertain source map (e.g. an unfinished YAML header) is copy-only. */ }
}

export function canInsertAfterParagraph(selected: ModelSelection): boolean {
  return paragraphEnd(selected) !== undefined
}

function insertAnswer(selected: ModelSelection, output: string) {
  const end = paragraphEnd(selected)
  if (end === undefined) throw new Error('无法确定选文所在段落，请复制回答。')
  const source = selected.expected, eol = newline(source), rest = source.slice(end)
  const answer = output.replace(/\r\n?/g, '\n').replace(/^\s*\n/, '').trimEnd()
  if (!answer) throw new Error('回答为空，未写入文档。')

  // Ensure neither edge of the reply absorbs its neighbour (e.g. an open fence
  // or two lists merging across a blank line). Probe EOF with a plain paragraph.
  const following = rest.replace(/^(?:[ \t]*\r?\n)+/, '') || '正文'
  const after = 2 + answer.split('\n').length + 1
  const tokens = blocks.parse('正文\n\n' + answer + '\n\n' + following, {})
  if (tokens.some(({ map }) => map && (map[0] < 2 && map[1] > 2 || map[0] < after && map[1] > after))) {
    throw new Error('回答可能改变相邻段落的格式，请复制回答。')
  }
  const extra = rest.trim() && !/^\r?\n[ \t]*\r?\n/.test(rest) ? eol : ''
  return source.slice(0, end) + eol + eol + answer.replace(/\n/g, eol) + extra + rest
}

export async function applyModelResult(ctx: DocumentToolsContext, selected: ModelSelection, output: string, replacing: boolean) {
  if (!selected.applicable) throw new Error('选文无法对应唯一源码位置，请复制结果或在编辑器重新选择')
  const { path, expected, from, to } = selected
  if (!replacing && (ctx.path() !== path || ctx.content() !== expected)) throw new Error('文档已变化，请重新选择或复制回答。')
  const next = replacing ? expected.slice(0, from) + output.replace(/\r?\n/g, newline(expected)) + expected.slice(to)
    : insertAnswer(selected, output)
  await ctx.edit(path, expected, next)
}
