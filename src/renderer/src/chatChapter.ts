import { documentBlocks } from './chatBlocks'

/** One-based source line. Include subsections until the next sibling or ancestor. */
export function chatChapter(markdown: string, line: number) {
  if (!Number.isInteger(line) || line < 1 || /\r(?!\n)/.test(markdown)) return
  // Skip block parsing when even an ATX or Setext heading marker is absent.
  if (!/^[ \t\uFEFF]*[#=-]/m.test(markdown)) return
  try {
    const { tokens, starts, headerLines } = documentBlocks(markdown)
    const current = line - headerLines - 1
    if (current < 0 || current >= starts.length) return
    let first = -1, depth = 0
    let after = starts.length - (markdown.endsWith('\n') ? 1 : 0)
    for (const token of tokens) {
      if (token.type !== 'heading_open' || token.level !== 0 || !token.map) continue
      const index = token.map[0], level = Number(token.tag.slice(1))
      if (index <= current) {
        first = index
        depth = level
        continue
      }
      if (first < 0) return
      if (level <= depth) { after = index; break }
    }
    if (first < 0) return
    return {
      text: markdown.slice(starts[first], starts[after]),
      startLine: headerLines + first + 1,
      endLine: headerLines + after,
    }
  } catch { /* An uncertain source map (e.g. unfinished YAML) cannot be quoted. */ }
}
