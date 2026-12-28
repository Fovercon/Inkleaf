import { baseName, documentDirectory, documentRoot, stripMdExt } from './util'

function comparable(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s_-]/g, '')
}

/** Paths retain their MRU order. Keep timestamps only for the same ten documents. */
export function recentHistory(paths: string[], dates?: Record<string, number>, rename?: (path: string) => string | null) {
  const recent: string[] = [], recentOpenedAt: Record<string, number> = {}
  for (const path of paths) {
    if (typeof path !== 'string' || !path.startsWith('/')) continue
    const next = rename?.(path) ?? path
    if (recent.includes(next)) continue
    recent.push(next)
    const opened = dates?.[path]
    if (opened && Number.isSafeInteger(opened) && opened > 0) recentOpenedAt[next] = opened
    if (recent.length === 10) break
  }
  return { recent, recentOpenedAt }
}

export function recentGroups(documents: ReturnType<typeof recentDocuments>, dates: Record<string, number>, now: Date) {
  // Local calendar days can be shorter or longer than 24 hours.
  const today = new Date(now).setHours(0, 0, 0, 0)
  const yesterday = new Date(today).setDate(now.getDate() - 1)
  const groups = new Map<string, typeof documents>()
  for (const doc of documents) {
    const opened = dates[doc.path]
    const day = !opened || opened > now.getTime() ? '未记录日期'
      : opened >= today ? '今天' : opened >= yesterday ? '昨天' : '更早'
    if (!groups.has(day)) groups.set(day, [])
    groups.get(day)!.push(doc)
  }
  return groups
}

/** Keep the library name for external files. Never look above a library root for a label. */
export function recentDocuments(paths: string[], current: string | null, roots: string[]) {
  const entries = paths.map(path => {
    const file = baseName(path), name = stripMdExt(file) || file
    const root = documentRoot(path, current, roots)
    if (!root) return { path, file, name, location: '其他位置', short: '其他位置' }

    const library = root === current ? '' : baseName(root) || '/'
    const dir = documentDirectory(path, root)
    const location = [library, dir].filter(Boolean).join('/') || '书库根目录'
    const parts = dir.split('/').filter(Boolean)
    if (parts.length && comparable(parts.at(-1)!) === comparable(name)) parts.pop()
    const tail = parts.length > 2 ? ['…', parts.at(-1)] : parts
    const short = [library, ...tail].filter(Boolean).join('/') || (dir ? '当前书库' : '书库根目录')
    return { path, file, name, location, short }
  })

  return entries.map(entry => {
    const { path, file, name, location, short } = entry
    const matching = entries.filter(other => other.name === name)
    // Restore context if shortening would merge siblings such as a.md and a/a.md.
    const collision = matching.some(other => other !== entry && (other.short === short || other.location === short))
    const directory = collision ? location : short
    const siblings = matching.filter(other => other.location === location)
    // File and library names can both coincide. Keep numbering stable across recent-list reorders.
    const copies = siblings.filter(other => other.file === file).map(other => other.path).sort()
    const prefix = copies.length > 1 ? `${copies.indexOf(path) + 1} · ` : ''
    return {
      path, name: siblings.some(other => other.file !== file) ? file : name,
      directory: prefix + directory, label: `${file} · ${prefix}${location}`,
    }
  })
}
