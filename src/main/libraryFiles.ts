import { documentReader, type DocumentReader } from './document-reader'
import fs from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import path from 'node:path'
import chokidar from 'chokidar'
import type { FsEvent, TreeNode } from '../shared/ipc'

export interface LibraryReader extends DocumentReader {
  exists(file: string): Promise<boolean>
  tree(root: string): Promise<TreeNode[]>
  list(root: string): Promise<string[]>
  read(file: string): Promise<string>
  watch(root: string, change: (event: FsEvent) => void): { close(): Promise<void> }
}

async function readTree(root: string): Promise<TreeNode[]> {
  const walk = async (dir: string): Promise<TreeNode[]> => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (dir === root) throw error
      return []
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'))
    const files: TreeNode[] = []
    const dirs: TreeNode[] = []
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) dirs.push({ name: e.name, path: p, type: 'dir' })
      else if (e.isFile() && /\.(md|markdown|mdx)$/i.test(e.name)) files.push({ name: e.name, path: p, type: 'file' })
    }
    // walk subdirectories in parallel, then attach children
    const children = await Promise.all(dirs.map((d) => walk(d.path)))
    dirs.forEach((d, i) => {
      d.children = children[i]
    })
    // dirs first, keep name order within each group
    return [...dirs, ...files]
  }
  return walk(root)
}

async function listMarkdown(root: string): Promise<string[]> {
  const files: string[] = []
  const walk = async (dir: string) => {
    let entries: Dirent[]
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) await walk(p)
      else if (e.isFile() && /\.(md|markdown|mdx)$/i.test(e.name)) files.push(p)
    }
  }
  await walk(root)
  return files
}

function watchLibrary(root: string, change: (event: FsEvent) => void) {
  const watcher = chokidar.watch(root, {
    ignored: /(^|[/\\])\.|node_modules/,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 60 },
  })
  // A failed watch must not take unrelated reads down with the utility.
  let warned = false
  watcher.on('error', error => {
    if (warned) return
    warned = true
    console.warn('Library watch failed', (error as NodeJS.ErrnoException).code)
    change({ event: 'watch-error', path: root })
  })
  const emit = (event: FsEvent['event']) => (file: string) => change({ event, path: file })
  watcher.on('add', emit('add')).on('unlink', emit('unlink')).on('change', emit('change'))
    .on('addDir', emit('addDir')).on('unlinkDir', emit('unlinkDir'))
  return watcher
}

export const libraryFiles: LibraryReader = {
  ...documentReader,
  exists: file => fs.access(file).then(() => true, () => false),
  tree: readTree,
  list: listMarkdown,
  read: file => fs.readFile(file, 'utf8'),
  watch: watchLibrary,
}
