// A tab strip has at most twelve documents. Compare only siblings with the
// same filename, taking one more level than their longest common suffix.
export function tabLabels(paths: string[], root: string | null) {
  const prefix = root && (root.endsWith('/') ? root : root + '/')
  const tabs = paths.map(path => {
    const relative = prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path
    const parts = relative.split('/').filter(Boolean)
    const name = parts.pop() ?? path
    return { name, parts, directory: '', hint: '' }
  })
  for (const tab of tabs) {
    let depth = 0
    for (const other of tabs) {
      if (tab === other || tab.name !== other.name) continue
      let n = 1
      while (n <= tab.parts.length && tab.parts.at(-n) === other.parts.at(-n)) n++
      depth = Math.max(depth, n)
    }
    if (!depth) continue
    const suffix = tab.parts.slice(-depth).join('/')
    tab.directory = suffix === '根目录' ? './根目录' : suffix || '根目录'
  }
  for (const tab of tabs) {
    const chars = Array.from(tab.directory)
    tab.hint = tab.directory
    if (chars.length <= 10) continue
    // Keep the first differing character even when a long common prefix
    // would push it beyond the ellipsis. Assistive text keeps the full label.
    let first = chars.length, last = 0
    for (const other of tabs) {
      if (tab === other || tab.name !== other.name) continue
      const peer = Array.from(other.directory)
      let n = 0
      while (n < chars.length && chars[n] === peer[n]) n++
      first = Math.min(first, n)
      last = Math.max(last, n)
    }
    if (last < 9) tab.hint = chars.slice(0, 9).join('') + '…'
    else {
      // Two pairs may share an ending (e.g. 2026北…甲/乙 and 2026南…甲/乙).
      const start = last - first > 2 ? Math.max(0, first - 1) : 0
      const head = (start ? '…' : '') + chars.slice(start, start + 2).join('')
      const tail = chars.slice(last - 2, last + 3).join('') + (last + 3 < chars.length ? '…' : '')
      tab.hint = head + '…' + tail
    }
  }
  // If several differences fall inside the omitted middle, keep even these
  // abbreviations distinct. Sort by the source directory, never tab order.
  for (const tab of tabs) {
    if (!tab.hint) continue
    const same = tabs.filter(t => t.name === tab.name && t.hint === tab.hint)
    if (same.length > 1) {
      same.sort((a, b) => a.directory.localeCompare(b.directory))
      same.forEach((t, i) => { t.hint += ' · ' + (i + 1) })
    }
  }
  return tabs
}
