/** 渲染层共享的文本转义与路径格式化工具。 */

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function baseName(p: string): string {
  return p.split('/').pop() ?? p
}

/** Prefer the active library. Else use the closest known root, never a partial directory name. */
export function documentRoot(path: string, current: string | null, recent: string[]): string | null {
  const inside = (root: string) => path.startsWith(root === '/' ? '/' : root + '/')
  if (current && inside(current)) return current
  let match: string | null = null
  for (const root of recent) if (inside(root) && (!match || root.length > match.length)) match = root
  return match
}

/** Use a library-relative path in lists, without exposing the user's home directory. */
export function documentDirectory(path: string, root: string | null, includeLibrary = false): string {
  const parent = path.slice(0, path.lastIndexOf('/'))
  if (!root) return baseName(parent)
  const dir = parent.slice(root === '/' ? 1 : root.length + 1)
  return includeLibrary ? [baseName(root), dir].filter(Boolean).join('/') : dir
}

export function stripMdExt(p: string): string {
  return baseName(p).replace(/\.(md|markdown|mdx)$/i, '')
}

/** The suggested filename and exported title must never include parent directories. */
export function exportName(file: string): string {
  return stripMdExt(file.replaceAll('\\', '/')) || 'export'
}
