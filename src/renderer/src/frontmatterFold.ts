import { foldService, unfoldEffect } from '@codemirror/language'
import { EditorState, StateField, type Text } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import { readProperties } from '../../shared/markdown-tools'

type Header = { from: number; to: number }
// Remember the first closing delimiter even if the YAML is invalid.
// An opening delimiter without a closing line has end === null.
type HeaderCheck = { end: number | null; fold: Header | null }

function closingLineEnd(doc: Text, first = 2, last = doc.lines): number | null {
  if (first > last) return null
  let end = doc.line(first).from - 1
  for (const line of doc.iterLines(first, last + 1)) {
    end += 1 + line.length
    if (/^(?:---|\.\.\.)[ \t]*$/.test(line)) return end
  }
  return null
}

function checkHeader(doc: Text, end?: number): HeaderCheck | null {
  const first = doc.line(1)
  if (!/^\uFEFF?---(?:ya?ml)?\s*$/.test(first.text)) return null
  const to = end ?? closingLineEnd(doc)
  if (to === null) return { end: null, fold: null }
  // Markdown rules around a paragraph and invalid YAML stay visible.
  try {
    if (readProperties(doc.sliceString(0, to)).length) return { end: to, fold: { from: first.to, to } }
  } catch { /* not a valid property mapping */ }
  return { end: to, fold: null }
}

const headerLine = Decoration.line({ class: 'cm-frontmatter' }).range(0)
const metadata = Decoration.mark({ class: 'cm-md-properties' })
const headerCheck = StateField.define<HeaderCheck | null>({
  create: state => checkHeader(state.doc),
  update(previous, tr) {
    if (!tr.docChanged) return previous
    const boundary = previous?.end ?? tr.startState.doc.line(1).to
    if (tr.changes.touchesRange(0, boundary)) return checkHeader(tr.newDoc)
    if (!previous || previous.end !== null) return previous

    // No closing delimiter existed. Only changed lines (including lines
    // joined by a deletion) could have become one.
    const doc = tr.newDoc
    let end: number | null = null
    tr.changes.iterChangedRanges((_a, _b, from, to) => {
      if (end === null) end = closingLineEnd(doc, doc.lineAt(from).number, doc.lineAt(to).number)
    })
    return end === null ? previous : checkHeader(doc, end)
  },
  provide: field => [
    foldService.of((state, from) => from === 0 ? frontmatterRange(state) : null),
    // Reuse the validated range, including both delimiters. Invalid YAML and
    // ordinary Markdown between rules keep their usual highlighting.
    EditorView.decorations.from(field, check => check?.fold
      ? Decoration.set([headerLine, metadata.range(0, check.fold.to)])
      : Decoration.none),
  ],
})

export function frontmatterRange(state: EditorState): Header | null {
  return state.field(headerCheck)?.fold ?? null
}

export const frontmatterFold = [
  headerCheck,
  // CodeMirror reveals folds when the cursor enters them. Also reveal the
  // header if the opening delimiter is edited outside the collapsed range.
  EditorState.transactionExtender.of(tr => {
    const range = frontmatterRange(tr.startState)
    if (!range || !tr.docChanged || !tr.changes.touchesRange(0, range.to)) return null
    const effect = unfoldEffect.of(range).map(tr.changes)
    return effect ? { effects: effect } : null
  }),
  EditorState.phrases.of({ 'Fold line': '折叠', 'Unfold line': '展开', 'folded code': '已折叠', unfold: '展开' }),
  EditorView.theme({
    '.cm-frontmatter .cm-foldPlaceholder': {
      color: 'var(--control-secondary-ink)', backgroundColor: 'var(--panel)', borderColor: 'var(--border)',
      borderRadius: '5px', padding: '1px 6px', marginLeft: '6px', font: '12px var(--font-ui)',
    },
    '.cm-frontmatter .cm-foldPlaceholder::before': { content: '"文档属性 "' },
    '.cm-frontmatter .cm-foldPlaceholder:hover': { color: 'var(--control-accent-ink)', backgroundColor: 'var(--accent-soft)' },
  }),
]
