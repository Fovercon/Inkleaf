import { element, toolDialog } from './toolDialog'
import { currentAppearance, isDark } from './theme'
import { clonePreviewForExport } from './codeBlockTools'
import { exportName } from './util'

const EXPORT_CSS_EXTRA = `
  html, body { display: block; height: auto; overflow: visible; margin: 0; padding: 0; }
  .md-preview { margin: 0 auto; padding: 48px var(--reading-padding, 12px) 90px; box-sizing: border-box; }
  @media print {
    body { background: #fff; }
    .mermaid-block { background: var(--diagram-paper, transparent); print-color-adjust: exact; }
    .md-preview { max-width: 100%; padding: 0; }
    pre, table, figure, .mermaid-block, .katex-display { page-break-inside: avoid; }
    h1, h2, h3, h4 { page-break-after: avoid; }
  }
`

export function chooseDiagramFallback(problem: string): Promise<'cancel' | 'retry' | 'source'> {
  const d = toolDialog('导出图表')
  d.footer.querySelector('button')!.textContent = '取消导出'
  d.body.append(element('p', problem + ' 可重新渲染，或用源码代替尚未生成的图表。'))
  return new Promise(resolve => {
    d.dialog.addEventListener('close', () => resolve('cancel'), { once: true })
    d.button('以源码导出', () => { resolve('source'); d.dialog.close() })
    d.button('重试渲染', () => { resolve('retry'); d.dialog.close() })
  })
}

function escapeContent(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

async function toDataUrl(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) })
    if (!r.ok) return null
    const buf = new Uint8Array(await r.arrayBuffer())
    const chunks: string[] = []
    for (let i = 0; i < buf.length; i += 0x8000) {
      chunks.push(String.fromCharCode(...buf.subarray(i, i + 0x8000)))
    }
    const type = r.headers.get('content-type') ?? 'application/octet-stream'
    return `data:${type};base64,${btoa(chunks.join(''))}`
  } catch {
    return null
  }
}

// Chromium resolves relative links against the temporary print file. Use the
// source path only for comparison, never as a replacement link or <base>.
function preparePdfLinks(clone: HTMLElement, file: string) {
  const source = new URL('file:///')
  source.pathname = file.replaceAll('\\', '/').replaceAll('%', '%25')
  for (const link of clone.querySelectorAll('a[href], area[href], a[xlink\\:href]')) {
    const href = link.getAttribute('href') ?? link.getAttribute('xlink:href') ?? ''
    const target = URL.parse(href, source)
    if (target && /^(https?|ftps?|mailto|tel|sms):$/.test(target.protocol)) continue
    if (target?.hash && target.protocol === source.protocol && target.host === source.host && target.pathname === source.pathname) {
      link.removeAttribute('xlink:href')
      link.setAttribute('href', target.hash)
    } else {
      link.replaceWith(...link.childNodes)
    }
  }
}

export async function buildStandaloneHtml(previewEl: HTMLElement, file: string, kind: 'html' | 'pdf' = 'html'): Promise<string> {
  const { theme, style, texture, accent } = currentAppearance()
  const title = exportName(file)
  const clone = clonePreviewForExport(previewEl)
  // Workspace links and image diagnostics contain resolved filesystem paths.
  // Keep only their display text on the copy shared by HTML and PDF.
  for (const link of clone.querySelectorAll('a[data-wikilink]')) {
    link.replaceWith(...link.childNodes)
  }
  if (kind === 'pdf') preparePdfLinks(clone, file)
  for (const error of clone.querySelectorAll('.image-error[data-image-error]')) {
    error.replaceWith(error.querySelector('.image-error-alt')?.textContent || '图片加载失败')
  }
  const scale = document.documentElement.style.getPropertyValue('--font-scale')
  if (scale) clone.style.setProperty('--font-scale', scale)
  // The SVG is rendered with light labels in dark mode, even on white paper.
  if (isDark() && clone.querySelector('.mermaid-block')) {
    clone.style.setProperty('--diagram-paper', getComputedStyle(document.body).backgroundColor)
  }
  let css = ''
  try {
    const res = await fetch('renderer.css')
    if (res.ok) css = await res.text()
  } catch {
    /* fall back to bare content */
  }

  // embed local/remote images as data URLs so the file is truly standalone
  const imgs = Array.from(clone.querySelectorAll('img'))
  for (const img of imgs) {
    img.removeAttribute('data-image-path')
    img.removeAttribute('data-image-status')
    const src = img.getAttribute('src') ?? ''
    if (src.startsWith('data:')) continue
    const data = src && await toDataUrl(src)
    if (data) img.src = data
    else img.replaceWith(img.alt || '图片加载失败')
  }

  // embed KaTeX woff2 fonts only when the document actually contains math
  if (clone.querySelector('.katex')) {
    for (const m of [...css.matchAll(/url\((['"]?)(?:\.\/)?(assets\/[^)'"]+?\.woff2)\1\)/g)]) {
      const data = await toDataUrl(m[2])
      if (data) css = css.replace(m[0], `url(${data})`)
    }
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeContent(title)}</title>
</head>
<body data-theme="${escapeContent(theme)}" data-style="${escapeContent(style)}" data-accent="${escapeContent(accent)}" data-texture="${texture}">
<style>${css}${EXPORT_CSS_EXTRA}</style>
${clone.outerHTML}
</body>
</html>`
}
