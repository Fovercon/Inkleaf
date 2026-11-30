import { structuredPatch } from 'diff'

const maxPreviewRows = 120
const maxLineChars = 240
const omission = '…〔省略〕…'

function lineRange(start: number, count: number): string {
  if (count === 0) return '（空）'
  return count === 1 ? `第 ${start} 行` : `第 ${start}–${start + count - 1} 行`
}

/** Tokenizing millions of blank lines can cost more memory than the source itself. */
function exceedsLineBudget(content: string): boolean {
  const limit = 200_000
  if (content.length < limit) return false
  let offset = -1
  for (let i = 0; i < limit; i++) {
    offset = content.indexOf('\n', offset + 1)
    if (offset === -1) return false
  }
  return true
}

function changedBounds(before: string, after: string) {
  const sharedLength = Math.min(before.length, after.length)
  let start = 0, tail = 0
  while (start < sharedLength && before.charCodeAt(start) === after.charCodeAt(start)) start++
  while (start + tail < sharedLength && before.charCodeAt(before.length - tail - 1) === after.charCodeAt(after.length - tail - 1)) tail++
  return { start, oldEnd: before.length - tail, newEnd: after.length - tail }
}

/** Keep the ends of the changed range, with some context on each side. */
function excerpt(text: string, start = 0, end = text.length, budget = maxLineChars): string {
  if (text.length <= budget) return text
  const margin = Math.floor(budget / 4)
  const from = Math.max(0, start - margin)
  const to = Math.min(text.length, end + margin)
  const half = Math.floor(budget / 2)
  const section = to - from <= budget ? text.slice(from, to)
    : text.slice(from, from + half) + omission + text.slice(to - half, to)
  return (from > 0 ? omission : '') + section + (to < text.length ? omission : '')
}

function limitedRows(rows: string[], limit: number): string[] {
  if (rows.length <= limit) return rows
  const half = Math.floor(limit / 2)
  return [...rows.slice(0, half), `… 已省略 ${rows.length - half * 2} 行预览 …`, ...rows.slice(-half)]
}

function formatHunk(lines: string[], showFinalNewline: boolean): string[] {
  const contents = lines.map(line => line.slice(1))
  const snippets = contents.map(text => excerpt(text))
  // A run of replaced paragraphs appears as all removals followed by all additions.
  // When the runs line up, center each long paragraph on its own changed text.
  for (let i = 0; i < lines.length;) {
    if (lines[i][0] === ' ') { i++; continue }
    const removed: number[] = [], added: number[] = []
    while (i < lines.length && lines[i][0] !== ' ') {
      if (lines[i][0] === '-') removed.push(i)
      if (lines[i][0] === '+') added.push(i)
      i++
    }
    if (removed.length !== added.length) continue
    for (let j = 0; j < removed.length; j++) {
      const old = contents[removed[j]], next = contents[added[j]]
      if (old.length <= maxLineChars && next.length <= maxLineChars) continue
      const { start, oldEnd, newEnd } = changedBounds(old, next)
      snippets[removed[j]] = excerpt(old, start, oldEnd)
      snippets[added[j]] = excerpt(next, start, newEnd)
    }
  }
  return lines.flatMap((line, i) => {
    if (line[0] === '\\') return showFinalNewline ? ['  （文件末尾无换行）'] : []
    return [(line[0] === '-' ? '−' : line[0]) + ' ' + snippets[i]]
  })
}

export function lineDiff(before: string, after: string): string {
  if (before === after) return '内容相同'
  const patch = exceedsLineBudget(before) || exceedsLineBudget(after) ? undefined
    : structuredPatch('', '', before, after, undefined, undefined, {
        context: 3, stripTrailingCr: true, maxEditLength: 2048, timeout: 150,
      })
  if (!patch) {
    const { start, oldEnd, newEnd } = changedBounds(before, after)
    const section = (text: string, end: number) =>
      limitedRows(excerpt(text, start, end, 2400).split(/\r?\n/), 40).join('\n') || '（空文档）'
    return ['逐行比较超出预览范围，仅展示两份内容在变更范围首尾的节选。', '', '原文节选', section(before, oldEnd),
      '', '修改后节选', section(after, newEnd)].join('\n')
  }
  if (!patch.hunks.length) return '仅换行符格式不同'

  const rows: string[] = []
  const showFinalNewline = before.endsWith('\n') !== after.endsWith('\n')
  for (const hunk of patch.hunks) {
    if (rows.length) rows.push('')
    rows.push(`原文${lineRange(hunk.oldStart, hunk.oldLines)} · 修改后${lineRange(hunk.newStart, hunk.newLines)}`)
    for (const row of formatHunk(hunk.lines, showFinalNewline)) rows.push(row)
  }
  return limitedRows(rows, maxPreviewRows).join('\n')
}
