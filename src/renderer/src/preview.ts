import MarkdownIt from 'markdown-it'
import { writingMarkdown } from './writingMarkdown'
import { jumpInPreview } from './readingNavigation'
import taskLists from 'markdown-it-task-lists'
import katexPlugin from '@vscode/markdown-it-katex'
import footnotePlugin from 'markdown-it-footnote'
import deflistPlugin from 'markdown-it-deflist'
import hljs from 'highlight.js/lib/common'
import DOMPurify from 'dompurify'
import { currentTheme, onThemeChange } from './theme'
import { isDarkTheme } from '../../shared/themes'
import { localImageMarkdownPlugin, prepareImageMarkup, bindPreviewImages } from './localImages'
import { addCodeBlockTools, clonePreviewForExport } from './codeBlockTools'
import {
  getMarkdownRevision,
  registerMarkdownPlugin,
  registerPostProcessor,
  registerCodeBlockProcessor,
  applyMarkdownPlugins,
  listPostProcessors,
  getCodeBlockProcessor,
  type RenderContext,
} from './pipeline'

// ---------------- 内置渲染能力的管线注册（与插件同一 API） ----------------

/** 语法层：KaTeX / 任务列表 / 脚注 / 定义列表 / callout / 行号与标题锚点 */
registerMarkdownPlugin((md) => {
  md.use(localImageMarkdownPlugin)
  md.use(katexPlugin as never)
  md.use(taskLists as never, { enabled: true, label: true })
  md.use(footnotePlugin as never)
  md.use(deflistPlugin as never)

  // tag block tokens with their source line so the preview can scroll-sync with the editor
  md.core.ruler.push('mdr_source_line', (state) => {
    for (const t of state.tokens) {
      if (t.map && t.nesting !== -1) {
        t.attrSet('data-source-line', String(t.map[0] + 1))
        t.attrSet('data-source-last-line', String(t.map[1]))
        if (t.type === 'fence' || t.type === 'code_block') state.env.codeSources.set(t.map[0] + 1, t.content)
      }
    }
  })

  // stable heading ids for outline jumps and #anchor links
  md.core.ruler.push('mdr_heading_id', (state) => {
    const used = new Set<string>()
    for (let i = 0; i < state.tokens.length; i++) {
      const t = state.tokens[i]
      if (t.type !== 'heading_open') continue
      const text = (state.tokens[i + 1]?.children ?? []).map((c) => c.content).join('')
      const base =
        text
          .trim()
          .toLowerCase()
          .replace(/[^\p{L}\p{N}\s-]/gu, '')
          .replace(/\s+/g, '-')
          .slice(0, 60) || 'section'
      let id = base
      let n = 2
      while (used.has(id)) id = `${base}-${n++}`
      used.add(id)
      t.attrSet('id', id)
    }
  })
})

registerMarkdownPlugin(writingMarkdown)

// preview task checkbox -> editor source line write-back
let taskToggleHandler: ((line: number, checked: boolean) => void) | null = null
export function setTaskToggleHandler(fn: (line: number, checked: boolean) => void) {
  taskToggleHandler = fn
}

const imageSources = new WeakMap<HTMLElement, ReadonlyMap<string, string>>()

/** Native image diagnostics / link hints / checkbox listeners follow external transforms. */
registerPostProcessor((container, ctx) => {
  bindPreviewImages(container, ctx, imageSources.get(container) ?? new Map())

  // hover tooltip with the target URL for external links
  container.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((a) => {
    const href = a.getAttribute('href') ?? ''
    if (/^https?:/i.test(href) && !a.title) a.title = href
  })

  container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const li = cb.closest('li') as HTMLElement | null
      const line = Number(li?.dataset.sourceLine ?? 0)
      if (line > 0 && taskToggleHandler) taskToggleHandler(line, cb.checked)
    })
  })
})

// ---------------- markdown 实例（经管线装配） ----------------

let md: MarkdownIt = new MarkdownIt({
  html: true,
  linkify: true,
  highlight(code, lang) {
    if (lang && lang !== 'mermaid' && hljs.getLanguage(lang)) {
      try {
        return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
      } catch {
        /* fall through to escaped output */
      }
    }
    return ''
  },
})
// 装配延迟到首次渲染；插件注册变更（含反注册）时按版本号重建实例
let appliedRevision = -1
function ensurePipeline() {
  if (appliedRevision === getMarkdownRevision()) return
  appliedRevision = getMarkdownRevision()
  md = new MarkdownIt({
    html: true,
    linkify: true,
    highlight(code: string, lang: string) {
      if (lang && lang !== 'mermaid' && hljs.getLanguage(lang)) {
        try {
          return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
        } catch {
          /* fall through to escaped output */
        }
      }
      return ''
    },
  })
  applyMarkdownPlugins(md)
}

// ---------------- Mermaid：代码块处理器（懒加载 + 缓存） ----------------

function mermaidTheme(): 'dark' | 'default' {
  return isDarkTheme(currentTheme()) ? 'dark' : 'default'
}

let mermaidReady: Promise<typeof import('mermaid')['default']> | null = null
function mermaidInitOptions() {
  return {
    startOnLoad: false,
    suppressErrorRendering: true, // The preview presents a local source fallback.
    securityLevel: 'strict' as const,
    theme: mermaidTheme(),
    // pure SVG <text> labels: foreignObject HTML gets stripped by DOMPurify's SVG profile
    // useMaxWidth off: keep diagrams readable, the container scrolls horizontally instead
    flowchart: { htmlLabels: false, useMaxWidth: false },
    class: { htmlLabels: false, useMaxWidth: false },
    sequence: { useMaxWidth: false },
  }
}
function getMermaid() {
  if (!mermaidReady) {
    mermaidReady = import('mermaid').then((m) => {
      const mermaid = m.default
      mermaid.initialize(mermaidInitOptions())
      return mermaid
    })
  }
  return mermaidReady
}

// Only remember holders created by this processor, never lookalikes in Markdown.
interface MermaidBlock {
  holder: HTMLElement
  source: string
  theme?: ReturnType<typeof mermaidTheme>
}

const mermaidCache = new Map<string, string>()
let mermaidRevision = 0
let mermaidSeq = 0

registerCodeBlockProcessor('mermaid', async (pre, source) => {
  const frame = last
  if (!frame?.mermaids) return
  const holder = document.createElement('div')
  holder.className = 'mermaid-block'
  if (pre.dataset.sourceLine) holder.dataset.sourceLine = pre.dataset.sourceLine
  const block: MermaidBlock = { holder, source }
  frame.mermaids.push(block)
  // Keep the original source visible if a theme switch supersedes the first draw.
  while (last === frame && !block.theme) await drawMermaid(frame, block)
  if (last === frame) pre.replaceWith(holder)
})

async function drawMermaid(frame: LastRender, block: MermaidBlock) {
  const { holder, source } = block
  const theme = mermaidTheme()
  // A source fallback follows CSS. Leave it alone until an edit or explicit retry.
  if (block.theme === theme || holder.classList.contains('mermaid-error')) return
  const revision = mermaidRevision
  const stale = () => last !== frame || revision !== mermaidRevision
  const key = `${theme}\u0000${source}`
  try {
    let svg = mermaidCache.get(key)
    if (svg === undefined) {
      const mermaid = await getMermaid()
      if (stale()) return
      svg = (await mermaid.render(`mmd-${Date.now().toString(36)}-${mermaidSeq++}`, source)).svg
      if (stale()) return
      if (mermaidCache.size >= 60) mermaidCache.clear()
      mermaidCache.set(key, svg)
    }
    // mermaid renders node labels as foreignObject HTML regardless of htmlLabels;
    // DOMPurify's SVG profile strips that HTML (labels vanish), so the raw output is
    // kept as-is — safety comes from securityLevel:'strict' (labels escaped by mermaid)
    // plus the page CSP which blocks any script execution.
    holder.innerHTML = svg
  } catch {
    if (stale()) return
    holder.classList.add('mermaid-error')
    const msg = document.createElement('div')
    msg.className = 'mermaid-error-msg'
    msg.textContent = '⚠ Mermaid 渲染失败'
    const fallback = document.createElement('pre')
    fallback.textContent = source
    holder.replaceChildren(msg, fallback)
  }
  block.theme = theme
}

// ---------------- 渲染主流程 ----------------

interface LastRender {
  container: HTMLElement
  scroller: HTMLElement
  text: string
  filePath: string | null
  ready: Promise<void>
  mermaids?: MermaidBlock[]
  tasks: Promise<void>[]
  controller: AbortController
}

let last: LastRender | null = null

/** Aborted when the preview is replaced or cleared. */
export function currentPreviewSignal(): AbortSignal | undefined {
  return last?.controller.signal
}

/** A delayed render may still belong to the previous draft or tab. */
export function matchesPreviewSource(container: HTMLElement, filePath: string | null, text: string) {
  return last?.container === container && last.filePath === filePath && last.text === text
}

const renderedListeners = new Set<(container: HTMLElement, filePath: string | null) => void>()
export function onPreviewRendered(listener: (container: HTMLElement, filePath: string | null) => void): () => void {
  renderedListeners.add(listener)
  return () => { renderedListeners.delete(listener) }
}

/** Close-file transitions invalidate every pending render and theme callback. */
export function clearPreview(container: HTMLElement) {
  last?.controller.abort()
  last = null
  container.innerHTML = ''
  imageSources.delete(container)
}

function startRender(scroller: HTMLElement, container: HTMLElement, text: string, filePath: string | null): LastRender {
  last?.controller.abort()
  const frame: LastRender = { scroller, container, text, filePath, tasks: [], ready: Promise.resolve(), controller: new AbortController() }
  last = frame
  frame.ready = renderContent(frame)
  return frame
}

export function renderPreview(scroller: HTMLElement, container: HTMLElement, text: string, filePath: string | null) {
  return startRender(scroller, container, text, filePath).ready
}

/** Search navigation needs the same revision that produced the source offsets. */
export function ensurePreview(scroller: HTMLElement, container: HTMLElement, text: string, filePath: string) {
  if (last && matchesPreviewSource(container, filePath, text)) return last.ready
  return renderPreview(scroller, container, text, filePath)
}

async function renderContent(frame: LastRender) {
  const { container, text, filePath } = frame
  ensurePipeline()
  const big = text.length > 20000
  const t0 = big ? performance.now() : 0
  const codeSources = new Map<number, string>()
  const images = prepareImageMarkup(md.render(text, { codeSources }))
  const raw = images.html
  const t1 = big ? performance.now() : 0
  const html = DOMPurify.sanitize(raw, {
    ADD_ATTR: ['target', 'data-source-line', 'id', 'checked', 'disabled'],
  })
  const t2 = big ? performance.now() : 0
  if (last !== frame) return
  imageSources.set(container, images.sources)
  container.innerHTML = html
  const t3 = big ? performance.now() : 0

  const ctx: RenderContext = {
    filePath,
    baseDir: filePath ? filePath.slice(0, filePath.lastIndexOf('/')) : null,
    isCurrent: () => last === frame,
    trackTask: task => frame.tasks.push(task),
  }
  for (const fn of listPostProcessors()) {
    try { await fn(container, ctx) } catch (err) { console.error('[pipeline] 后处理失败', err) }
    if (last !== frame) return
  }
  const tm0 = big ? performance.now() : 0

  // custom code-block processors (```lang with a registered handler)
  frame.mermaids = []
  const blocks = Array.from(container.querySelectorAll<HTMLElement>('pre > code'))
  for (const code of blocks) {
    const lang = [...code.classList].find((c) => c.startsWith('language-'))?.slice('language-'.length) ?? ''
    const processor = getCodeBlockProcessor(lang)
    if (processor) {
      try { await processor(code.parentElement as HTMLElement, code.textContent ?? '', ctx) }
      catch (err) { console.error('[pipeline] 代码块处理失败', err) }
      if (last !== frame) return
    } else {
      // markdown-it maps fenced blocks to <code> and indented blocks to <pre>.
      const source = codeSources.get(Number(code.dataset.sourceLine ?? code.parentElement?.dataset.sourceLine))
      if (source !== undefined) addCodeBlockTools(code, lang, source, frame.controller.signal)
    }
  }

  if (last !== frame) return
  for (const listener of renderedListeners) { try { listener(container, filePath) } catch (error) { console.error(error) } }
  if (big) {
    const t4 = performance.now()
    console.log(
      `[perf] render ${(text.length / 1024) | 0}KB parse=${(t1 - t0) | 0}ms sanitize=${(t2 - t1) | 0}ms dom=${(tm0 - t3) | 0}ms mermaid=${(t4 - tm0) | 0}ms total=${(t4 - t0) | 0}ms`,
    )
  }
}

/** Take a single document revision, including diagram processors that run after paint. */
export async function snapshotForExport(scroller: HTMLElement, container: HTMLElement, text: string, filePath: string, retry: boolean) {
  const matches = (frame: LastRender | null): frame is LastRender =>
    !!frame && frame.container === container && frame.filePath === filePath && frame.text === text
  let frame = !retry && matches(last) ? last : startRender(scroller, container, text, filePath)
  const deadline = performance.now() + 30000
  for (;;) {
    const signal = frame.controller.signal
    let timer: number | undefined
    let finishWait!: () => void
    const interrupted = new Promise<void>(resolve => { finishWait = resolve })
    signal.addEventListener('abort', finishWait, { once: true })
    let timedOut = false
    timer = window.setTimeout(() => { timedOut = true; finishWait() }, Math.max(0, deadline - performance.now()))
    const { tasks, ready } = frame
    try {
      await Promise.race([ready.then(() => Promise.all(tasks)), interrupted])
    } finally {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', finishWait)
    }
    if (last !== frame) {
      if (!matches(last)) throw new Error('文档已切换或正文已更改，请重新导出。')
      frame = last
      continue
    }
    // A system appearance change can queue new SVGs while other diagrams load.
    if (!timedOut && frame.ready !== ready) continue
    const snapshot = clonePreviewForExport(container)
    const failed = snapshot.querySelectorAll('.diagram-status.error, .mermaid-error').length
    const problem = timedOut ? '预览仍有内容未完成渲染。' : failed ? `有 ${failed} 张图表渲染失败。` : ''
    snapshot.querySelectorAll('.diagram-status, .mermaid-error-msg').forEach(hint => hint.remove())
    return { snapshot, problem }
  }
}

let paper = currentTheme()
onThemeChange(async theme => {
  if (paper === theme) return
  const redrawDiagrams = isDarkTheme(paper) !== isDarkTheme(theme)
  paper = theme
  if (redrawDiagrams) {
    mermaidRevision++
    mermaidReady = null
  }
  const frame = last
  if (!frame) return
  const blocks = frame.mermaids
  if (blocks) {
    if (!redrawDiagrams || !blocks.length) return
    // Keep the live document and its selection, folds, scroll positions and
    // running diagram requests. Serialize changes with Mermaid's initial pass.
    const revision = mermaidRevision
    frame.ready = frame.ready.then(async () => {
      for (const block of blocks) {
        if (last !== frame || revision !== mermaidRevision) return
        await drawMermaid(frame, block)
      }
    })
    return frame.ready
  }
  // A DOM postprocessor is still pending. Restart it with a fresh context.
  const { scroller, container, text, filePath } = frame
  const scroll = scroller.scrollTop
  const render = startRender(scroller, container, text, filePath)
  await render.ready
  if (last === render) scroller.scrollTop = scroll
})

export function handleLinkClick(scroller: HTMLElement, container: HTMLElement, onOpenMd: (path: string) => void) {
  container.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    const href = a.getAttribute('href') ?? ''
    if (href.startsWith('#')) {
      if (e.defaultPrevented) return
      // The document fragment belongs to the preview, not the app shell.
      e.preventDefault()
      if (href === '#') return jumpInPreview(scroller)
      let id = href.slice(1)
      try { id = decodeURIComponent(id) } catch { /* a literal % in an id */ }
      const target = container.querySelector(`#${CSS.escape(id)}`)
      if (target) jumpInPreview(scroller, target)
      return
    }
    if (/^https?:/i.test(href)) {
      e.preventDefault()
      window.open(href, '_blank', 'noopener')
      return
    }
    if (/\.md$/i.test(href.split('?')[0].split('#')[0]) && last?.filePath) {
      e.preventDefault()
      const baseDir = last.filePath.slice(0, last.filePath.lastIndexOf('/'))
      const clean = decodeURIComponent(href.split('?')[0].split('#')[0])
      onOpenMd(`${baseDir}/${clean}`.replace(/\/{2,}/g, '/'))
    }
  })
}
