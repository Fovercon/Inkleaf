import { app, ipcMain, dialog, BrowserWindow, shell, Menu, type WebContents } from 'electron'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import chokidar from 'chokidar'
import { CH, TreeNode, ConfirmOptions, FsEvent, TagCount, Backlink } from '../shared/ipc'
import * as indexService from './index-service'
import { localAssets } from './local-assets'
import { KnowledgeService } from './knowledge-service'
import { DocumentHistory, DiskConflict } from './document-history'

export type { TreeNode } from '../shared/ipc'

let libraryRoot: string | null = null
let watcher: chokidar.FSWatcher | null = null
let libraryGeneration = 0
let libraryRequest = 0
let fileListRevision = 0
let sessionWrites: Promise<void> = Promise.resolve()
/** cached flat .md file list for the quick switcher; invalidated on fs events */
let fileListCache: { root: string; generation: number; revision: number; files: string[] } | null = null
let historyStore: DocumentHistory | null = null
export const documentHistory = () => historyStore ??= new DocumentHistory(path.join(app.getPath('userData'), 'history'))

async function libraryDocument(p: string): Promise<string> {
  if (!libraryRoot || typeof p !== 'string' || !/\.(md|markdown|mdx)$/i.test(p)) throw new Error('请选择书库中的 Markdown 文档')
  const root = await fs.realpath(libraryRoot), real = await fs.realpath(p)
  const relative = path.relative(root, real)
  if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative) || !(await fs.stat(real)).isFile()) throw new Error('文档不在当前书库内')
  return p
}

export const getLibraryRoot = () => libraryRoot
export const flushSessionWrites = () => sessionWrites.catch(() => {})

function broadcast(channel: string, payload?: unknown) {
  BrowserWindow.getAllWindows().forEach((w) => w.webContents.send(channel, payload))
}

const sessionPath = () => path.join(app.getPath('userData'), 'session.json')

async function readSessionFromDisk(): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await fs.readFile(sessionPath(), 'utf8'))
  } catch {
    return {}
  }
}

async function readSession(): Promise<Record<string, unknown>> {
  await sessionWrites.catch(() => {})
  return readSessionFromDisk()
}

async function commitSession(s: Record<string, unknown>) {
  await fs.mkdir(path.dirname(sessionPath()), { recursive: true })
  const temporary = sessionPath() + '.tmp'
  await fs.writeFile(temporary, JSON.stringify(s, null, 2), { mode: 0o600 })
  await fs.rename(temporary, sessionPath())
  void rebuildDockMenu()
}

async function writeSession(s: Record<string, unknown>) {
  const snapshot = JSON.parse(JSON.stringify(s)) as Record<string, unknown>
  sessionWrites = sessionWrites.catch(() => {}).then(() => commitSession(snapshot))
  return sessionWrites
}

/** macOS dock menu: open actions + the five most recent files */
export async function rebuildDockMenu() {
  if (process.platform !== 'darwin' || !app.dock) return
  const session = await readSession()
  const recents = Array.isArray(session.recentFiles) ? (session.recentFiles as string[]) : []
  const send = (action: string) =>
    BrowserWindow.getAllWindows().forEach((w) => w.webContents.send('menu', action))
  const template: Electron.MenuItemConstructorOptions[] = [
    { label: '打开文件…', click: () => send('open-file') },
    { label: '打开文件夹…', click: () => send('open-folder') },
  ]
  if (recents.length) {
    template.push({ type: 'separator' })
    for (const p of recents.slice(0, 5)) {
      template.push({ label: p.split('/').pop() ?? p, click: () => send(`open-path:${p}`) })
    }
  }
  app.dock.setMenu(Menu.buildFromTemplate(template))
}

async function patchSession(patch: Record<string, unknown>) {
  sessionWrites = sessionWrites.catch(() => {}).then(async () => {
    const s = await readSessionFromDisk()
    Object.assign(s, patch)
    await commitSession(s)
  })
  return sessionWrites
}

async function readTree(root: string): Promise<TreeNode[]> {
  const walk = async (dir: string): Promise<TreeNode[]> => {
    let entries: fsSync.Dirent[]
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

async function startWatch(root: string, generation: number) {
  await stopWatch()
  if (generation !== libraryGeneration || libraryRoot !== root) return
  watcher = chokidar.watch(root, {
    ignored: /(^|[/\\])\.|node_modules/,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 60 },
  })
  const emit = (event: string) => (p: string) => {
    if (generation !== libraryGeneration || libraryRoot !== root) return
    fileListRevision++
    fileListCache = null
    if (event === 'unlink' || event === 'unlinkDir') indexService.unindexPath(p)
    else void indexService.indexFile(p)
    broadcast(CH.fsEvent, { event, path: p })
  }
  watcher.on('add', emit('add')).on('unlink', emit('unlink')).on('change', emit('change'))
    .on('addDir', emit('addDir')).on('unlinkDir', emit('unlinkDir'))
}

export async function stopWatch() {
  const current = watcher
  watcher = null
  if (current) await current.close().catch(() => {})
}

export function registerIpc() {
  let indexReady = Promise.resolve()
  const relationScans = new WeakMap<WebContents, AbortController>()
  ipcMain.handle(CH.dialogOpenFolder, async () => {
    const r = await dialog.showOpenDialog({
      title: '选择 Markdown 书库文件夹',
      properties: ['openDirectory', 'createDirectory'],
    })
    return r.canceled ? null : r.filePaths[0]
  })

  ipcMain.handle(CH.dialogOpenFile, async () => {
    const r = await dialog.showOpenDialog({
      title: '打开 Markdown 文件',
      properties: ['openFile'],
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'mdx'] }],
    })
    return r.canceled ? null : r.filePaths[0]
  })

  ipcMain.handle(CH.dialogSaveNewFile, async (e, dir: string, defaultName: string, mode?: 'copy') => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: mode === 'copy' ? '另存未保存的文档副本' : '新建 Markdown 文件',
      defaultPath: path.join(dir, defaultName),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    }
    const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    return r.canceled ? null : r.filePath
  })

  ipcMain.handle(CH.libOpen, async (_e, root: string) => {
    const request = ++libraryRequest
    try {
      if (typeof root !== 'string' || !path.isAbsolute(root) || !(await fs.stat(root)).isDirectory()) return null
      root = path.resolve(root)
      // Keep the previous library usable until both scanning and persistence succeed.
      const tree = await readTree(root)
      if (request !== libraryRequest) return null
      const transition = sessionWrites.catch(() => {}).then(async () => {
        if (request !== libraryRequest) return false
        const saved = await readSessionFromDisk()
        if (request !== libraryRequest) return false
        const previousGeneration = libraryGeneration
        const documentState = saved.libraryRoot === root ? {} : { lastFile: null, tabs: [], activeIndex: -1 }
        await commitSession({ ...saved, ...documentState, libraryRoot: root })
        if (request !== libraryRequest) {
          // An in-flight rename may have completed after cancellation. This queue
          // restores the current root before any newer transition can persist.
          const closed = previousGeneration !== libraryGeneration && !libraryRoot
          await commitSession(closed ? { ...saved, libraryRoot: null, lastFile: null, tabs: [], activeIndex: -1 } : saved)
          return false
        }
        const generation = ++libraryGeneration
        fileListRevision++
        libraryRoot = root
        fileListCache = null
        indexService.clearIndex()
        localAssets.setLibraryRoot(root)
        void startWatch(root, generation).catch(() => {})
        indexReady = (async () => {
          // The file list is taken after committing the session so it includes
          // additions made while the tree or session was being prepared.
          const files = await listFiles(root)
          if (generation === libraryGeneration) await indexService.buildIndex(root, files)
        })().catch(() => {})
        return true
      })
      sessionWrites = transition.then(() => {}, () => {})
      return await transition && request === libraryRequest ? tree : null
    } catch { return null }
  })

  ipcMain.handle(CH.libTree, () => (libraryRoot ? readTree(libraryRoot).catch(() => []) : []))

  async function listFiles(root = libraryRoot, fresh = false): Promise<string[]> {
    if (!root || root !== libraryRoot) return []
    const generation = libraryGeneration
    while (generation === libraryGeneration && root === libraryRoot) {
      const revision = fileListRevision
      if (!fresh && fileListCache?.root === root && fileListCache.generation === generation && fileListCache.revision === revision) return fileListCache.files
      const files: string[] = []
      const walk = async (dir: string) => {
        let entries: fsSync.Dirent[]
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
      if (generation !== libraryGeneration || root !== libraryRoot) return []
      if (revision !== fileListRevision) continue
      fileListCache = { root, generation, revision, files }
      return files
    }
    return []
  }

  const knowledge = new KnowledgeService(() => libraryRoot, () => String(libraryGeneration), () => listFiles(libraryRoot, true), documentHistory(), async file => {
    await indexService.indexFile(file); broadcast(CH.fsEvent, { event: 'change', path: file })
  })
  ipcMain.handle(CH.tagPreview, (_e, from, to) => knowledge.tagPreview(from, to))
  ipcMain.handle(CH.createDocument, (_e, relative, content, existing, from) => knowledge.create(relative, content, existing, from))
  ipcMain.handle(CH.indexRelations, async (event, target: string | null, scanMentions?: boolean) => {
    relationScans.get(event.sender)?.abort()
    if (typeof target !== 'string') return { backlinks: [], mentions: [] }
    const controller = new AbortController(), generation = libraryGeneration
    relationScans.set(event.sender, controller)
    const abort = () => controller.abort()
    event.sender.once('destroyed', abort)
    try {
      await indexReady
      if (controller.signal.aborted || generation !== libraryGeneration) return { backlinks: [], mentions: [] }
      return await indexService.queryRelations(target, scanMentions === true, controller.signal)
    } finally {
      event.sender.removeListener('destroyed', abort)
      if (relationScans.get(event.sender) === controller) relationScans.delete(event.sender)
    }
  })
  ipcMain.handle(CH.advancedSearch, (_e, options) => knowledge.search(options))
  ipcMain.handle(CH.replacePreview, (_e, options, replacement) => knowledge.preview(options, replacement))
  ipcMain.handle(CH.batchApply, (_e, id, paths) => knowledge.apply(id, paths))
  ipcMain.handle(CH.libListFiles, () => listFiles())

  ipcMain.handle(CH.searchText, async (_e, query: string, isRegex?: boolean) => {
    if (!libraryRoot || !query.trim()) return []
    try {
      const report = await knowledge.search({ query, regex: isRegex })
      const perFile = new Map<string, number>()
      return report.matches.filter(hit => { const count = perFile.get(hit.path) ?? 0; perFile.set(hit.path, count + 1); return count < 20 }).slice(0, 300)
    } catch { return [] } // Preserve the legacy quick-palette empty-result contract.
  })

  ipcMain.handle(CH.libClose, async () => {
    libraryRequest++
    libraryGeneration++
    fileListRevision++
    libraryRoot = null
    fileListCache = null
    indexService.clearIndex()
    localAssets.setLibraryRoot(null)
    // Queue persistence immediately, before a newer open can enter the same queue.
    const stopping = stopWatch()
    const persisting = patchSession({ libraryRoot: null, lastFile: null, tabs: [], activeIndex: -1 })
    await Promise.all([stopping, persisting])
  })

  ipcMain.handle(CH.fsRead, async (_e, p: string) => {
    const epoch = localAssets.epoch
    const content = await fs.readFile(p, 'utf8')
    await localAssets.registerDocument(p, epoch)
    return content
  })
  ipcMain.handle(CH.imageResolve, (_e, source: string, documentPath: string) => localAssets.resolveImage(source, documentPath))

  ipcMain.handle(CH.fsWrite, async (_e, p: string, content: string, expected?: string | null) => {
    try { await documentHistory().write(p, content, expected) }
    catch (error) {
      if (expected !== undefined && error instanceof DiskConflict) return { disk: error.disk }
      throw error
    }
  })
  ipcMain.handle(CH.historyList, async (_e, p: string) => documentHistory().list(await libraryDocument(p)))
  ipcMain.handle(CH.historyVersion, async (_e, p: string, id: string) => documentHistory().version(await libraryDocument(p), id))
  ipcMain.handle(CH.historyCapture, async (_e, p: string) => documentHistory().capture(await libraryDocument(p)))
  ipcMain.handle(CH.historyRestore, async (_e, p: string, id: string, expected: string) => {
    const value = await documentHistory().restore(await libraryDocument(p), id, expected)
    await indexService.indexFile(p)
    broadcast(CH.fsEvent, { event: 'change', path: p })
    return value
  })
  ipcMain.handle(CH.historyLimit, (_e, limit: number) => documentHistory().setLimit(limit))

  // used for pasted images; creates parent directories as needed
  ipcMain.handle(CH.fsWriteBinary, async (_e, p: string, base64: string) => {
    await fs.mkdir(path.dirname(p), { recursive: true })
    await fs.writeFile(p, Buffer.from(base64, 'base64'))
  })

  ipcMain.handle(CH.fsRename, async (_e, oldPath: string, newPath: string) => {
    if (fsSync.existsSync(newPath)) return { ok: false, error: '同名文件已存在' }
    try {
      await documentHistory().relocate(oldPath, newPath)
      await fs.rename(oldPath, newPath)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: String(err) }
    }
  })

  ipcMain.handle(CH.fsTrash, (_e, p: string) => shell.trashItem(p))

  ipcMain.handle(CH.fsMkdir, (_e, dir: string) => fs.mkdir(dir, { recursive: true }))

  ipcMain.handle(CH.fsExists, (_e, p: string) => fsSync.existsSync(p))

  ipcMain.handle(CH.dialogPickImage, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: '插入图片',
      properties: ['openFile'] as Array<'openFile'>,
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'] }],
    }
    const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return r.canceled ? null : r.filePaths[0]
  })

  // copies an image into <docDir>/assets with a timestamped name; returns the destination path
  ipcMain.handle(CH.fsCopyImage, async (_e, src: string, destDir: string) => {
    try {
      await fs.mkdir(destDir, { recursive: true })
      const name = src.split('/').pop() ?? 'image.png'
      const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '.png'
      const dest = path.join(destDir, `img-${Date.now()}${ext}`)
      await fs.copyFile(src, dest)
      return dest
    } catch {
      return null
    }
  })

  ipcMain.handle(CH.dialogConfirm, async (e, opts: ConfirmOptions) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return false
    const r = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons: ['取消', opts.okLabel ?? '确定'],
      defaultId: 1,
      cancelId: 0,
      title: opts.title,
      message: opts.message,
    })
    return r.response === 1
  })

  ipcMain.handle(CH.dialogSaveFailure, async (event, detail: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || event.senderFrame !== event.sender.mainFrame) return 'stay'
    const result = await dialog.showMessageBox(win, {
      type: 'warning', title: '文档尚未保存', message: '未能保存所有编辑',
      detail: '可重试写入原文件，或为未保存的文档分别另存副本后继续。\n' + detail,
      buttons: ['返回文档', '重试保存', '另存副本…', '放弃未保存的编辑'], defaultId: 0, cancelId: 0,
    })
    return ['stay', 'retry', 'copy', 'discard'][result.response] ?? 'stay'
  })

  ipcMain.handle(CH.exportSavePath, async (e, defaultName: string, ext: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const options = {
      title: '导出',
      defaultPath: defaultName,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    }
    const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    return r.canceled ? null : r.filePath
  })

  ipcMain.handle(CH.exportPdf, async (_e, html: string, target: string) => {
    const tmp = path.join(app.getPath('temp'), `mdr-export-${Date.now()}.html`)
    await fs.writeFile(tmp, html, 'utf8')
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
    try {
      await win.loadFile(tmp)
      await new Promise((r) => setTimeout(r, 500)) // let embedded fonts/images settle
      const buf = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0.7, bottom: 0.7, left: 0.6, right: 0.6 },
      })
      await fs.writeFile(target, buf)
      return { ok: true }
    } catch (err) {
      return { ok: false, error: String(err) }
    } finally {
      win.destroy()
      await fs.unlink(tmp).catch(() => {})
    }
  })

  ipcMain.handle(CH.shellReveal, (_e, p: string) => {
    // CI has no desktop file manager. xdg-open's browser fallback can inherit
    // the test log pipe and keep it open after Electron has exited.
    if (process.env.MDR_TEST) return
    shell.showItemInFolder(p)
  })

  ipcMain.handle(CH.indexTags, (): TagCount[] => indexService.queryTags())
  ipcMain.handle(CH.indexBacklinks, (_e, name: string): Backlink[] => indexService.queryBacklinks(name))
  ipcMain.handle(CH.indexResolve, (_e, name: string, from?: string): string | null => indexService.resolveName(name, from))
  ipcMain.handle(CH.indexPeek, (_e, p: string): Promise<{ title: string; excerpt: string } | null> =>
    indexService.peekDoc(p))
  ipcMain.handle(CH.indexFilesByTag, (_e, tag: string): string[] => indexService.queryFilesByTag(tag))
  ipcMain.handle(CH.indexListNames, (): { name: string; path: string }[] => indexService.listNames())

  ipcMain.handle(CH.sessionGet, () => readSession())
  ipcMain.handle(CH.sessionSet, (_e, s: Record<string, unknown>) => writeSession(s))

  // macOS window chrome: unsaved dot + proxy file icon in the titlebar
  ipcMain.handle(CH.winEdited, (_e, edited: boolean) => {
    if (process.platform === 'darwin') BrowserWindow.getAllWindows().forEach((w) => w.setDocumentEdited(edited))
  })
  ipcMain.handle(CH.winFile, (_e, p: string | null) => {
    BrowserWindow.getAllWindows().forEach((w) => {
      if (p) {
        if (process.platform === 'darwin') w.setRepresentedFilename(p)
        w.setTitle(p.split('/').pop() ?? '墨页 · Inkleaf')
      } else {
        if (process.platform === 'darwin') w.setRepresentedFilename('')
        w.setTitle('墨页 · Inkleaf')
      }
    })
  })
}
