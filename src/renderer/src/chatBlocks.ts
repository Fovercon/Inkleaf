import MarkdownIt from 'markdown-it'
import katexPlugin from '@vscode/markdown-it-katex'
import footnotePlugin from 'markdown-it-footnote'
import deflistPlugin from 'markdown-it-deflist'
import { frontmatter } from '../../shared/markdown-tools'

// Use preview block rules without rendering inline content or running document plugins.
export const blocks = new MarkdownIt({ html: true }).use(katexPlugin as never).use(footnotePlugin as never).use(deflistPlugin as never)
blocks.core.ruler.enableOnly(['normalize', 'block'])

// Markdown-it maps refer to normalized body lines. Slice only the original
// source so CRLFs, whitespace and any Markdown syntax survive unchanged.
export function documentBlocks(source: string) {
  const fm = frontmatter(source)
  const starts = [fm.end]
  let headerLines = 0
  for (let i = 0; i < source.length; i++) {
    if (source[i] !== '\n') continue
    if (i < fm.end) headerLines++
    else starts.push(i + 1)
  }
  return { starts, headerLines, tokens: blocks.parse(fm.body.replace(/^\uFEFF/, ''), {}) }
}
