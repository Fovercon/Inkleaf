import '../styles/app.css'
import '../styles/preview.css'
import '../styles/codeBlockTools.css'
import 'katex/dist/katex.min.css'

import { getState, saveState, runtime, PaneKey, ThemePref } from './state'
import { baseName, documentRoot, exportName, stripMdExt } from './util'
import { recentDocuments, recentGroups, recentHistory } from './recentDocuments'
import { renderHomeActivity } from './home'
import { applyTheme, setTheme, onThemeChange, isDark } from './theme'
import { setupAppearancePicker } from './appearancePicker'
import { themes } from '../../shared/themes'
import { FileTree } from './fileTree'
import { reviewSaveConflict, ConflictDeferred } from './saveConflictDialog'
import { EditorPane, SaveConflict, writeDraft } from './editor'
import { clearPreview, currentPreviewSignal, renderPreview, ensurePreview, snapshotForExport, handleLinkClick, setTaskToggleHandler, onPreviewRendered } from './preview'
import { DocumentOutline } from './outline'
import { jumpInPreview } from './readingNavigation'
import { setupReadingFind } from './readingFind'
import { setupSync } from './syncScroll'
import { preserveReadingPosition } from './readingPosition'
import { setupLightbox } from './lightbox'
import { openPalette } from './commandPalette'
import { buildStandaloneHtml, chooseDiagramFallback } from './export'
import { setupUpdater } from './updater'
import { setupPlatformUi } from './platform'
import { setupTooltips } from './tooltips'
import { registerCommand, runCommand } from './commands'
import { applyFocusModes, toggleFocusMode, toggleTypewriter, setupFocusHighlight } from './focus'
import { setWikilinkNav } from './wikilink'
import { setBacklinkNav, refreshBacklinks } from './backlink'
import { TabManager, type DocSession } from './docSession'
import { setupDocumentTabs } from './documentTabs'
import { bootPlugins, onPluginStateChange, pluginSnapshot } from './pluginRuntime'
import { openPluginCenter, setupPluginCenter } from './pluginCenter'
import { registerModelPlugin } from './modelReader'
import { chatPane, setupChatWorkspace } from './chatWorkspace'
import { sizeChat } from './chatResize'
import { openServiceSettings } from './serviceSettings'
import { registerDiagramPlugins } from './diagrams'
import { registerCalloutPlugin } from './bundled-callout'
import { openHistory, openProperties, type DocumentToolsContext } from './documentTools'
import { openMedia } from './mediaTools'
import { openTable } from './tableTools'
import { openDaily, openTemplates } from './writingTools'
import { normalizeLibraryRoot, recentLibraryRoots, rememberLibrary, saveLibraryWorkspace, libraryWorkspace, openLibraries, openLayouts } from './workspaces'
import { openAdvancedSearch, openTagRename } from './searchTools'
import { revealSearchResult, verifySearchRevision } from './searchResult'
import type { SearchMatch } from '../../shared/knowledge'
import { setupReadingSettings, openReadingSettings, setupPreferenceFeedback } from './readingSettings'
import { openDocumentTools } from './toolMenu'
import { element } from './toolDialog'
import { registerPanel, listPanels, getPanel, attachResizer, fitWorkspace, type PanelDef, type PanelSlot } from './panels'
import { setupImmersiveReading, type ReadingOrigin } from './immersive'
import { activateLayout, setupLayoutMenu, updateLayoutMenu } from './layoutModes'

const $ = (s: string) => document.querySelector<HTMLElement>(s)!

const toolbar = $('#toolbar')
const toolbarButtons = [...toolbar.querySelectorAll('button')]
const sidebar = $('#sidebar')
const rightRail = $('#right-panes')
const editorPane = $('#editor-pane')
const previewPane = $('#preview-pane')
const previewScroll = $('#preview-scroll')
const outlinePane = $('#outline-pane')
const preview = $('#preview')
const outlineNav = $('#outline')
const outline = new DocumentOutline(preview, outlineNav, previewScroll)
const editorHost = $('#editor-host')
const treeHost = $('#file-tree')
const saveStateEl = $('#save-state')
const emptyState = $('#empty-state')
const fileTitle = $('#file-title')

const editor = new EditorPane()
const { setImmersive, rememberOrigin } = setupImmersiveReading(previewScroll, editor, origin => {
  activateLayout(origin?.mode ?? 'reading')
  applyWorkspaceMode(origin)
})
const tree = new FileTree(treeHost)
const tabs = new TabManager()
tabs.onTabsChanged = () => {
  renderTabs()
  session.tabs = tabs.paths()
  session.activeIndex = tabs.activeIndex
  persistSession()
}

let renderTimer: number | null = null
let scrollSaveTimer: number | null = null
let session: Record<string, unknown> = {}

function cancelPendingPreview() {
  if (renderTimer === null) return
  clearTimeout(renderTimer)
  renderTimer = null
}

// ---------------- layout ----------------

/** 声明式注册内置侧栏面板，统一管理面板布局。 */
function registerBuiltinPanels() {
  registerPanel({
    id: 'sidebar', slot: 'left', el: sidebar, resizer: $('#resizer-sidebar'),
    min: 160, max: 480, defaultWidth: 224,
  })
  registerPanel({
    id: 'outline', slot: 'right', el: outlinePane, widthTarget: $('#right-panes'), resizer: $('#resizer-outline'),
    min: 160, max: 420, defaultWidth: 184,
  })
  registerPanel({
    id: 'backlink', slot: 'right', el: $('#backlink-pane'), widthTarget: $('#right-panes'), resizer: $('#resizer-outline'),
    min: 160, max: 420, defaultWidth: 184, sharesWidth: 'outline',
  })
}

let modelDocument: string | null | undefined
let foldChat: (() => void) | undefined
let preferredRail: PanelSlot | undefined

function keepReadingPosition(change: () => void) {
  preserveReadingPosition(previewScroll, preview, change)
}

const switchLayout: typeof activateLayout = (mode, override) => {
  const origin = rememberOrigin(getState().layoutMode, mode, preferredRail)
  activateLayout(mode, override)
  applyWorkspaceMode()
  // Entering a wider pane can reflow the page even without a user scroll.
  if (origin) origin.readingTop = previewScroll.scrollTop
}

function applyWorkspaceMode(origin?: ReadingOrigin) {
  preferredRail = origin?.rail
  const resume = origin && origin.readingTop === previewScroll.scrollTop
  positionPanes(() => {
    keepReadingPosition(applyLayout)
    applyFocusModes()
    editor.setTypewriter(getState().typewriter, !resume)
    if (resume) {
      previewScroll.scrollTop = origin.previewTop
      if (editor.view) editor.view.scrollDOM.scrollTop = origin.editorTop
    }
  }, !resume)
}

// During a drag, use the same constraints as the final layout without
// persisting tentative widths or re-rendering the toolbar and home screen.
function sizePanes(widths = getState().widths) {
  const hidden = getState().collapsed
  const panelWidth = (p: PanelDef) => {
    const owner = p.sharesWidth ? getPanel(p.sharesWidth) ?? p : p
    const saved = widths[owner.id]
    return Number.isFinite(saved) ? Math.min(owner.max, Math.max(owner.min, saved)) : owner.defaultWidth
  }
  const right = listPanels().filter(p => p.slot === 'right' && !hidden[p.id])
  const rightWidth = hidden.rightRail ? 0 : Math.max(0, ...right.map(panelWidth))
  const leftWidth = hidden.sidebar ? 0 : panelWidth(getPanel('sidebar')!)
  const split = !!runtime.currentFile && !hidden.editor && !hidden.preview
  // When asking alongside a split document, give each pane at least 360px
  // of text after allowing for editor gutters, paper margins and scrollbars.
  const readingMin = 368 + getState().readingPadding * 2
  const writingMin = 432
  const singleMin = Math.max(writingMin, readingMin)
  if (chatPane) sizeChat(singleMin)
  const width = $('#workspace').clientWidth
  const splitMin = readingMin + writingMin
  const compact = !!chatPane && split && width < splitMin
  const reserve = chatPane ? (split ? splitMin : singleMin) : undefined
  const fit = fitWorkspace(width, split, leftWidth, rightWidth, preferredRail, reserve)
  // Keep the previous width while a closing rail fades out of the flex row.
  if (fit.left) sidebar.style.width = fit.left + 'px'
  if (fit.right) rightRail.style.width = fit.right + 'px'
  const keepBoth = !!chatPane && split && !compact
  const previewReserve = keepBoth ? readingMin : Math.min(340, Math.ceil(fit.documentWidth / 2))
  const limit = Math.min(1400, fit.documentWidth - previewReserve)
  const editorWidth = Number.isFinite(widths.editor) ? Math.max(240, widths.editor) : 400
  const editorOnly = hidden.preview || (compact && chatPane === 'editor')
  editorPane.style.width = editorOnly ? '' : Math.min(keepBoth ? Math.max(writingMin, editorWidth) : editorWidth, limit) + 'px'
  $('#resizer-editor').setAttribute('aria-valuemin', String(keepBoth ? writingMin : 240))
  $('#resizer-editor').setAttribute('aria-valuemax', String(limit))
  return { ...fit, compact, railsFit: reserve === undefined || width >= reserve + 192 }
}

function applyLayout() {
  if (modelDocument !== runtime.currentFile) {
    modelDocument = runtime.currentFile
    window.dispatchEvent(new Event('inkleaf-document-changed'))
  }
  const s = getState()
  document.body.classList.toggle('ai-chat-open', !!chatPane)
  const fit = sizePanes()
  const collapsed = (id: string) => !!s.collapsed[id] || (fit.compact && (id === 'editor' || id === 'preview') && id !== chatPane)
  const switcher = $('#chat-pane-switch')
  switcher.hidden = !fit.compact
  if (fit.compact) switcher.textContent = chatPane === 'editor' ? '切到阅读' : '切到编辑'
  editorPane.classList.toggle('pane-collapsed', collapsed('editor'))
  $('#cursor-position').hidden = collapsed('editor')
  previewPane.classList.toggle('pane-collapsed', collapsed('preview'))
  updateLayoutMenu()
  // Backlink refresh checks every ancestor for visibility. Reveal the rail
  // before its children so reopening it actually loads the current document.
  // An inert rail immediately gives up its tab stops, even mid-transition.
  sidebar.inert = !fit.left
  rightRail.inert = !fit.right
  rightRail.classList.toggle('pane-collapsed', !fit.right)
  for (const p of listPanels()) {
    const c = collapsed(p.id) || !fit[p.slot]
    const visibilityChanged = p.el.classList.contains('pane-collapsed') !== c
    p.el.classList.toggle('pane-collapsed', c)
    if (p.id === 'backlink' && visibilityChanged) void refreshBacklinks(runtime.currentFile)
    $(`#btn-toggle-${p.id}`)?.setAttribute('aria-pressed', String(!c))
  }
  $('#resizer-outline').classList.toggle('pane-collapsed', !fit.right)
  $('#resizer-sidebar').classList.toggle('pane-collapsed', !fit.left)
  const immersive = s.layoutMode === 'immersive' && !!runtime.currentFile && collapsed('editor')
    && !collapsed('preview') && !fit.left && !fit.right && !document.body.classList.contains('ai-chat-open')
  setImmersive(immersive)
  $('#right-rail-expand').hidden = !!fit.right || !runtime.currentFile || immersive || !fit.railsFit
  $('#sidebar-expand').hidden = !!fit.left || immersive || !fit.railsFit
  // with the preview hidden the editor takes over the full area
  editorPane.classList.toggle('fill', collapsed('preview') && !collapsed('editor'))
  $('#resizer-editor').classList.toggle('pane-collapsed', collapsed('editor') || collapsed('preview'))
  $('#btn-toggle-editor').setAttribute('aria-pressed', String(!collapsed('editor')))
  $('#btn-toggle-preview').setAttribute('aria-pressed', String(!collapsed('preview')))
  const welcome = !runtime.currentFile && !runtime.libraryRoot
  // Broad :has() selectors here made progress and gutter mutations restyle
  // every paragraph of an open document. Layout changes are much rarer.
  const libraryHome = !runtime.currentFile && !!runtime.libraryRoot
  document.body.classList.toggle('welcome', welcome)
  $('#workspace').classList.toggle('library-home', libraryHome)
  emptyState.classList.toggle('visible', welcome)
  $('#workspace').inert = welcome
  updateToolbar()
  $('#library-empty').classList.toggle('visible', libraryHome)
  if (!runtime.currentFile) renderHome()
}

function renderHome() {
  if (runtime.currentFile) return
  if (runtime.libraryRoot) {
    $('#library-empty-title').textContent = tabs.count ? '继续阅读' : tree.hasDocuments ? '选择一篇文档' : '书库还是空的'
    $('#library-empty-description').textContent = tabs.count
      ? '点击上方标签回到文档，或从书库中另选一篇。'
      : tree.hasDocuments ? '从书库打开文档，或新建一页开始写作。' : '新建第一页，或将 Markdown 文件放入书库文件夹。'
  }
  renderHomeActivity(runtime.libraryRoot, getState().recent, openRecentDocument, openLibrary)
}

function openRecentDocument(path: string, newTab: boolean) {
  void openFile(path, { newTab, fromRecent: true })
}

function showRecentLibraries() {
  openLibraries(openLibrary, openFolderAction, () => {
    renderHome()
    if (getState().sidebarTab === 'recent') renderRecent()
  })
}

function togglePane(key: PaneKey) {
  if ((key === 'editor' || key === 'preview') && !$('#chat-pane-switch').hidden) {
    $('#chat-pane-switch').click()
    return
  }
  const s = getState()
  // never leave both editor and preview hidden
  if ((key === 'editor' || key === 'preview') && !s.collapsed[key]) {
    const other: PaneKey = key === 'editor' ? 'preview' : 'editor'
    if (s.collapsed[other]) s.collapsed[other] = false
  }
  const panel = getPanel(key)
  if (panel) {
    const opening = panel.el.classList.contains('pane-collapsed')
    if (opening && panel.slot === 'right') s.collapsed.rightRail = false
    preferredRail = opening ? panel.slot : undefined
    s.collapsed[key] = !opening
  } else {
    s.collapsed[key] = !s.collapsed[key]
    preferredRail = undefined
  }
  saveState()
  positionPanes(() => keepReadingPosition(applyLayout), true)
}

function showRightRail(show: boolean) {
  const { collapsed } = getState()
  collapsed.rightRail = !show
  if (show && collapsed.outline && collapsed.backlink) collapsed.outline = false
  preferredRail = show ? 'right' : undefined
  saveState()
  positionPanes(() => keepReadingPosition(applyLayout), true)
}

function setupRailButtons(id: string, toggle: (show: boolean) => void) {
  const expand = $('#' + id + '-expand'), collapse = $('#' + id + '-collapse')
  const activate = (show: boolean, event: MouseEvent) => {
    toggle(show)
    // Keyboard activation needs a new focus target. Moving it on a pointer
    // click would immediately show the opposite action's tooltip.
    if (event.detail > 0) return
    const target = show ? collapse : expand
    if (target.getClientRects().length) target.focus()
    else $('#btn-layout-menu').focus()
  }
  expand.onclick = event => activate(true, event)
  collapse.onclick = event => activate(false, event)
}

// ---------------- files ----------------

let sessionSave = Promise.resolve()
function persistSession() {
  const snapshot = structuredClone(session)
  sessionSave = sessionSave.catch(() => {}).then(() => window.mdr.setSession(snapshot)).catch(error => console.error('Session save failed', error))
}

let libraryLoads = 0
let choosingFolder: 'library' | 'new-file' | null = null
let choosingFile = false
let libraryFailure: string | null = null

function updateLibraryFeedback() {
  const busy = libraryLoads > 0 || choosingFolder !== null
  const feedback = $('#library-feedback')
  const message = libraryLoads > 0 ? '正在打开书库…'
    : choosingFolder === 'new-file' ? '请选择保存这篇笔记的文件夹。'
    : choosingFolder ? '请选择书库文件夹…' : libraryFailure
  feedback.hidden = !message
  feedback.textContent = message ?? ''
  feedback.classList.toggle('loading', busy)
  feedback.classList.toggle('error', !busy && !!libraryFailure)
  document.body.classList.toggle('library-loading', busy)
  sidebar.setAttribute('aria-busy', String(libraryLoads > 0))
  $('#home-activity').inert = busy || choosingFile
  for (const id of ['btn-open-folder', 'empty-open-folder', 'btn-open-file', 'empty-open-file', 'library-open-file', 'btn-new-file', 'empty-new-file', 'library-new-file', 'library-switch', 'empty-switch-library', 'home-switch-library']) {
    const button = $('#' + id) as HTMLButtonElement
    button.disabled = busy || choosingFile
    const loading = busy && (choosingFolder === 'new-file' ? id === 'empty-new-file' : id === 'btn-open-folder' || id === 'empty-open-folder')
    button.classList.toggle('is-loading', loading)
    button.setAttribute('aria-busy', String(loading))
  }
}

async function withLibraryLoading<T>(operation: () => Promise<T>): Promise<T> {
  libraryLoads++
  libraryFailure = null
  updateLibraryFeedback()
  try { return await operation() }
  finally { libraryLoads--; updateLibraryFeedback() }
}

function isInLibrary(path: string, root = runtime.libraryRoot): boolean {
  if (!root) return false
  const normalized = normalizeLibraryRoot(root)
  return path === normalized || path.startsWith(normalized === '/' ? '/' : normalized + '/')
}
function parentDirectory(path: string): string {
  const separator = path.lastIndexOf('/')
  return separator === 0 ? '/' : path.slice(0, separator)
}

function rememberCurrentWorkspace() {
  if (runtime.libraryRoot) saveLibraryWorkspace(runtime.libraryRoot, {
    tabs: tabs.paths(), activeIndex: tabs.activeIndex, expanded: getState().expandedDirs, home: session.showHome === true,
  })
}

function setLibraryName(root: string | null) {
  $('#library-watch-warning').hidden = true
  activeTag = undefined
  tagRequest++
  $('#tag-list').replaceChildren()
  const name = root ? baseName(root) || '书库' : '我的书库'
  $('#library-name').textContent = name
  const menu = $('#library-file-menu')
  menu.title = name + ' · 新建或打开文件、切换书库'
  menu.setAttribute('aria-label', name + '，文件与书库菜单')
}

type OpenLibraryOptions = { restoreSession?: boolean; deferActivation?: boolean; forDocument?: boolean }
function openLibrary(root: string, options?: OpenLibraryOptions): Promise<boolean> {
  return withLibraryLoading(() => serializeNavigation(() => openLibraryNow(root, options)))
}

async function openLibraryNow(root: string, options?: OpenLibraryOptions): Promise<boolean> {
  const normalized = normalizeLibraryRoot(root)
  editor.setMutationLocked(true)
  try {
    try { await saveAllDocuments() }
    catch (error) {
      console.error('Save before opening library failed', error)
      libraryFailure = '当前编辑未能保存，请先保存后再切换书库。'
      return false
    }
    rememberCurrentWorkspace()
    const remembered = !options?.restoreSession ? libraryWorkspace(normalized) : undefined
    await sessionSave
    const treeData = await window.mdr.openLibrary(normalized)
    if (!treeData) throw new Error('Library is unavailable')
    runtime.libraryRoot = normalized
    session.libraryRoot = normalized
    if (!options?.restoreSession) closeFileUi()
    const filterInput = $('#tree-filter-input') as HTMLInputElement
    filterInput.value = ''
    const state = getState()
    // An explicit “Open library” must always reveal its tree. Loading a file
    // from outside this library should leave the chosen layout untouched.
    if (!options?.restoreSession && !options?.forDocument) {
      state.collapsed.sidebar = false
      preferredRail = 'left'
    }
    state.expandedDirs = remembered?.expanded ?? state.expandedDirs.filter(path => isInLibrary(path, normalized))
    const documentCount = tree.load(treeData, true)
    saveState()
    setLibraryName(normalized)
    rememberLibrary(normalized, documentCount)
    setSidebarTab(options?.deferActivation && state.sidebarTab === 'recent' ? 'recent' : 'files')
    if (remembered?.tabs.length) {
      tabs.restorePaths(remembered.tabs, remembered.activeIndex)
      if (remembered.home || options?.deferActivation) closeFileUi(true)
      else if (tabs.activePath) await openFileNow(tabs.activePath)
    }
    persistSession()
    applyLayout()
    return true
  } catch (error) {
    console.error('Opening library failed', error)
    libraryFailure = '无法打开所选书库，请检查文件夹是否存在且可以访问。'
    return false
  } finally { editor.setMutationLocked(false) }
}

async function openFolderAction(purpose: 'library' | 'new-file' = 'library') {
  if (libraryLoads || choosingFolder || choosingFile) return false
  choosingFolder = purpose
  libraryFailure = null
  updateLibraryFeedback()
  try {
    const root = await window.mdr.selectFolder(purpose)
    return root ? await openLibrary(root, { deferActivation: purpose === 'new-file' }) : false
  } catch (error) {
    console.error('Selecting library failed', error)
    libraryFailure = '无法选择书库，请重试。'
    return false
  } finally { choosingFolder = null; updateLibraryFeedback() }
}

async function openFileAction() {
  if (libraryLoads || choosingFolder || choosingFile) return
  choosingFile = true
  updateLibraryFeedback()
  try {
    const path = await window.mdr.selectFile()
    if (path) await openFile(path)
  } catch (error) { showDocumentError('无法打开文件', error) }
  finally { choosingFile = false; updateLibraryFeedback() }
}

let navigation = Promise.resolve()
let preparingUnload: Promise<boolean> | undefined
let interruptRead: (() => void) | undefined

function serializeNavigation<T>(operation: () => Promise<T>): Promise<T> {
  const result = navigation.then(operation)
  navigation = result.then(() => {}, () => {})
  return result
}

// Navigation runs serially. Only a view refresh or target read may yield to
// unload. Writes, conflict checks and user decisions must finish in order.
async function waitForNavigationRead<T>(read: () => Promise<T>): Promise<T | null> {
  if (preparingUnload) return null
  const interrupted = new Promise<null>(resolve => { interruptRead = () => resolve(null) })
  try { return await Promise.race([read(), interrupted]) }
  finally { interruptRead = undefined }
}

function cachedText(session: DocSession | null): string | null {
  const json = session?.editorJSON as { doc?: unknown; lineEnding?: string } | null
  return typeof json?.doc === 'string' ? json.lineEnding === '\r\n' ? json.doc.replace(/\n/g, '\r\n') : json.doc : null
}

function showDocumentError(title: string, error: unknown) {
  if (error instanceof ConflictDeferred) return
  const message = error instanceof Error ? error.message : String(error)
  console.error(title, error)
  void window.mdr.confirm({ title, message, okLabel: '知道了' })
}

async function saveDraftCopy(path: string, text: string, used: Set<string>): Promise<string | null> {
  const name = path.split('/').pop()!.replace(/\.(md|markdown|mdx)$/i, '') + ' - 副本.md'
  const target = await window.mdr.saveNewFile(parentDirectory(path), name, 'copy')
  if (!target) return null
  if (used.has(target)) throw new Error('请为草稿选择新的副本位置')
  const conflict = await window.mdr.writeFile(target, text, null)
  if (conflict) throw new Error('该位置已有文件，请为草稿选择新文件名')
  return target
}

async function resolveDraft(tab: DocSession, conflict: SaveConflict) {
  const active = () => editor.currentPath === tab.path
  const draft = () => {
    const text = active() ? editor.getContent() : cachedText(tab)
    if (text === null) throw new Error('无法读取草稿')
    return text
  }
  const readOriginal = async () => {
    try { return await window.mdr.readFile(tab.path) }
    catch (error) { if (await window.mdr.exists(tab.path)) throw error; return null }
  }
  await reviewSaveConflict(conflict, draft, readOriginal, disk => {
    if (disk !== draft()) return new SaveConflict(tab.path, disk)
    if (active()) editor.observeDiskContent(tab.path, disk)
    tab.diskContent = disk
    tab.dirty = false
    renderTabs()
    return null
  }, async readAfterCopy => {
    const text = draft()
    if (!await saveDraftCopy(tab.path, text, new Set(tabs.paths()))) return false
    // The draft is safe. Reload the latest original, including changes made while the picker was open.
    const disk = await readAfterCopy()
    if (draft() !== text) throw new Error('已另存副本，当前草稿又有修改，请重新核对')
    const current = active()
    if (current && disk !== null) {
      editor.openFile(tab.path, disk)
      await renderPreview(previewScroll, preview, disk, tab.path)
    }
    tab.dirty = false
    tab.editorJSON = null
    tab.diskContent = disk
    if (disk === null) await removeDeletedDocuments(tab.path)
    renderTabs()
    return true
  }, async reviewed => {
    if (reviewed.disk === null) throw new Error('原文件已被移除，请另存草稿')
    if (active()) await editor.saveNow(reviewed)
    else {
      const text = draft()
      await writeDraft(tab.path, text, reviewed.disk)
      tab.diskContent = text
      tab.dirty = false
    }
  })
}

async function captureCurrentDocument(): Promise<void> {
  try { await editor.saveNow() }
  catch (error) {
    const tab = editor.currentPath && tabs.get(tabs.indexOf(editor.currentPath))
    if (!(error instanceof SaveConflict) || !tab) throw error
    await resolveDraft(tab, error)
  }
  const path = editor.currentPath
  if (!path) return
  tabs.capturePath(path, editor.exportState(), rememberPreviewTop(path), editor.isDirty())
  const session = tabs.get(tabs.indexOf(path))
  if (session && !editor.isDirty()) session.diskContent = editor.getContent()
}

function rememberPreviewTop(path: string) {
  // Navigation can cancel the pending scroll save, even before the first
  // scroll event. A hidden preview has no trustworthy scroll position.
  const positions = getState().scrollByPath
  const visible = path === runtime.currentFile && previewScroll.clientHeight > 0
  const top = visible ? previewScroll.scrollTop : positions[path] ?? 0
  if (visible && positions[path] !== top) {
    positions[path] = top
    saveState()
  }
  return top
}

// A tab reopens at the ordinary reading width. Fold while the outgoing
// preview can still map the visible text back to that layout.
function leaveChatWorkspace() {
  if (!chatPane) return
  foldChat?.()
  const path = editor.currentPath
  if (!path) return
  const top = rememberPreviewTop(path)
  const tab = tabs.get(tabs.indexOf(path))
  if (tab) tab.scrollY = top
}

async function saveCachedTab(tab: DocSession): Promise<void> {
  if (!tab.dirty) return
  const text = cachedText(tab)
  if (text === null) throw new Error('未保存标签页的内容无法读取，请先回到该标签页保存')
  if (tab.diskContent === null) throw new Error('无法确认原文件版本，请另存草稿副本')
  try { await writeDraft(tab.path, text, tab.diskContent) }
  catch (error) {
    if (!(error instanceof SaveConflict)) throw error
    await resolveDraft(tab, error)
    return
  }
  tab.dirty = false
  tab.diskContent = text
}

async function saveAllDocuments(): Promise<void> {
  await captureCurrentDocument()
  for (const tab of tabs.all()) if (tab.path !== editor.currentPath) await saveCachedTab(tab)
}

async function saveDraftCopies(affected: readonly DocSession[]): Promise<boolean> {
  const used = new Set(tabs.paths())
  for (const tab of affected) {
    if (!tab.dirty) continue
    const text = tab.path === editor.currentPath ? editor.getContent() : cachedText(tab)
    if (text === null) throw new Error('无法读取未保存的标签，请返回文档后重试')
    const target = await saveDraftCopy(tab.path, text, used)
    if (!target) return false
    used.add(target)
  }
  return true
}

async function saveBeforeLeaving(write: () => Promise<void>, affected: readonly DocSession[]): Promise<boolean> {
  let copy = false
  for (;;) {
    try {
      if (copy) return await saveDraftCopies(affected)
      await write()
      return true
    } catch (error) {
      if (error instanceof ConflictDeferred) return false
      const choice = await window.mdr.resolveSaveFailure(error instanceof Error ? error.message : String(error))
      if (choice === 'stay') return false
      if (choice === 'discard') return true
      copy = choice === 'copy'
    }
  }
}

const renderTabs = setupDocumentTabs($('#tabbar'), tabs, () => runtime.currentFile, switchToTab, closeTabUi)

async function switchToTab(i: number): Promise<void> {
  const target = tabs.get(i)
  if (!target) return
  await openFile(target.path)
}

async function closeTabUi(i: number): Promise<void> {
  const closing = tabs.get(i)
  if (!closing) return
  await serializeNavigation(async () => {
    const index = tabs.indexOf(closing.path)
    if (index < 0) return
    const locksEditor = closing.path === editor.currentPath
    if (locksEditor) editor.setMutationLocked(true)
    try {
      if (!await saveBeforeLeaving(locksEditor ? captureCurrentDocument : () => saveCachedTab(closing), [closing])) return
      const savedIndex = tabs.indexOf(closing.path)
      if (savedIndex < 0) return // A removed original was recovered to a separate copy.
      closing.dirty = false
      const next = tabs.close(savedIndex)
      if (locksEditor) { leaveChatWorkspace(); editor.clear() }
      if (!next) closeFileUi()
      else if (session.showHome !== true) await openFileNow(next.path)
    } catch (error) { showDocumentError('保存失败，标签页仍保持打开', error) }
    finally { if (locksEditor) editor.setMutationLocked(false) }
  })
}

/** 首页保留标签、各自的编辑状态以及稍后要恢复的活动位置。 */
async function goHomeUi(): Promise<void> {
  await serializeNavigation(async () => {
    const locksEditor = !!editor.currentPath
    if (locksEditor) editor.setMutationLocked(true)
    try {
      await saveAllDocuments()
      closeFileUi(true)
    } catch (error) { showDocumentError('保存失败，仍停留在当前文档', error) }
    finally { if (locksEditor) editor.setMutationLocked(false) }
  })
}

/** 清空文档区 UI（所有标签已关或书库关闭时） */
function closeFileUi(keepTabs = false) {
  leaveChatWorkspace()
  cancelPendingPreview()
  if (scrollSaveTimer) { clearTimeout(scrollSaveTimer); scrollSaveTimer = null }
  if (!keepTabs && tabs.count) {
    tabs.restorePaths([], -1)
  }
  runtime.currentFile = null
  session.showHome = keepTabs && tabs.count > 0
  session.lastFile = null
  persistSession()
  void window.mdr.setWindowFile(null)
  void window.mdr.setWindowEdited(false)
  tree.markSelected(null)
  $('#recent-list').querySelector('[aria-current]')?.removeAttribute('aria-current')
  editor.clear()
  clearPreview(preview)
  outline.clear()
  fileTitle.textContent = ''
  document.title = '墨页 · Inkleaf'
  saveStateEl.textContent = ''
  updateBreadcrumb()
  void refreshBacklinks(null)
  applyLayout()
  renderTabs()
}

type OpenDocumentOptions = { line?: number; newTab?: boolean; anchor?: string; fromRecent?: boolean }

function openFile(path: string, opts?: OpenDocumentOptions): Promise<boolean> {
  const operation = () => serializeNavigation(async () => {
    if (preparingUnload) return false
    if (!isInLibrary(path)) {
      // Resolve after all prior navigation has finished. Restore background tabs
      // without briefly opening another document or moving it to the top of recents.
      const root = opts?.fromRecent ? documentRoot(path, null, recentLibraryRoots()) : null
      const switchLibrary = () => openLibraryNow(root ?? parentDirectory(path), { deferActivation: opts?.fromRecent, forDocument: true })
      const opened = libraryLoads ? await switchLibrary() : await withLibraryLoading(switchLibrary)
      if (!opened) return false
    }
    const opened = await openFileNow(path, opts)
    if (opened) { libraryFailure = null; updateLibraryFeedback() }
    return opened
  })
  return isInLibrary(path) ? operation() : withLibraryLoading(operation)
}

async function openFileNow(path: string, opts?: OpenDocumentOptions): Promise<boolean> {
  const existing = tabs.get(tabs.indexOf(path))
  // 已是当前文件：仅跳转
  if (editor.currentPath === path && runtime.currentFile === path && tabs.activePath === path && !existing?.stale) {
    const line = opts?.line ?? (opts?.anchor ? findHeadingLine(path, opts.anchor) : undefined)
    if (line) jumpToLine(line)
    return true
  }
  try {
    await captureCurrentDocument()
    // Always validate existence and freshness before restoring a cached buffer.
    let diskContent: string
    try {
      const content = await waitForNavigationRead(() => window.mdr.readFile(path))
      if (content === null) return false
      diskContent = content
    } catch (error) {
      if (existing?.dirty) {
        const exists = await waitForNavigationRead(() => window.mdr.exists(path))
        if (exists === null) return false
        if (exists) throw error
        await resolveDraft(existing, new SaveConflict(path, null))
        return false
      }
      updateRecent(getState().recent.filter(value => value !== path))
      const next = existing ? tabs.removePath(path) : tabs.get()
      if (!editor.currentPath || editor.currentPath === path || tabs.indexOf(editor.currentPath) < 0) {
        // Session restore can fall back to another tab. A recent-file click
        // targets one specific document, so leave all other tabs in the background.
        if (!opts?.fromRecent && next && next.path !== path) {
          editor.clear()
          runtime.currentFile = null
          return openFileNow(next.path)
        }
        closeFileUi(!!opts?.fromRecent)
      }
      showDocumentError('无法打开文件', error)
      return false
    }
    const text = cachedText(existing)
    // Reading the target or answering a conflict dialog can take time; flush any
    // input made in the current document during that wait before changing views.
    await captureCurrentDocument()
    const restored = !!existing?.editorJSON && (existing.dirty || !existing.stale && text === diskContent)
    const sess = tabs.activate(path, { newTab: opts?.newTab || session.showHome === true })
    leaveChatWorkspace()
    cancelPendingPreview()
    if (scrollSaveTimer) { clearTimeout(scrollSaveTimer); scrollSaveTimer = null }
    runtime.currentFile = path
    session.showHome = false
    session.lastFile = path
    session.recentFiles = [path, ...(Array.isArray(session.recentFiles) ? (session.recentFiles as string[]) : []).filter((x) => x !== path)].slice(0, 10)
    persistSession()
    void window.mdr.setWindowFile(path)
    tree.markSelected(path)
    if (restored) {
      const wasDirty = sess.dirty
      editor.setPath(path)
      const base = wasDirty ? sess.diskContent ?? diskContent : diskContent
      try { editor.loadState(sess.editorJSON, base) }
      catch { editor.openFile(path, wasDirty && text !== null ? text : diskContent, base) }
      editor.setDirty(wasDirty)
      if (wasDirty && sess.diskContent !== diskContent) editor.pauseForConflict(new SaveConflict(path, diskContent))
    } else editor.openFile(path, diskContent)
    if (!editor.isDirty()) updateSaveStatus(false)
    if (!sess.dirty) sess.diskContent = diskContent
    sess.stale = false
    const name = path.split('/').pop() ?? path
    fileTitle.textContent = name
    document.title = `${name} — 墨页 · Inkleaf`
    await renderPreview(previewScroll, preview, editor.getContent(), path)
    // Home hides the document body. Mount the active panes before restoring
    // scroll or navigating to a heading, otherwise Chromium clamps it to zero.
    const saved = restored ? sess.scrollY : getState().scrollByPath[path]
    const line = opts?.line ?? (opts?.anchor ? findHeadingLine(path, opts.anchor) : undefined)
    positionPanes(() => {
      applyLayout()
      renderTabs()
      if (line) jumpToLine(line)
      else previewScroll.scrollTop = saved ?? 0
    }, !line)
    outline.updateActiveHeading()
    tabs.capturePath(path, editor.exportState(), previewScroll.scrollTop, editor.isDirty())
    const s = getState()
    s.recentOpenedAt[path] = Date.now()
    updateRecent([path, ...s.recent])
    updateBreadcrumb()
    void refreshBacklinks(runtime.currentFile)
    return true
  } catch (error) {
    showDocumentError('无法切换文档，当前编辑仍已保留', error)
    return false
  }
}

/** 外部删除/关闭书库：从 tab 集中管理角度清理当前文档 */
async function removeDeletedDocuments(path: string, directory = false, keepDirty = false): Promise<void> {
  const matches = (p: string) => p === path || directory && p.startsWith(path + '/')
  const current = editor.currentPath
  const next = tabs.removePath(path, directory, keepDirty)
  // An external replacement can briefly unlink a file. Retain the history
  // and folds of any draft that the tab manager kept through the unlink.
  const removed = (p: string) => matches(p) && tabs.indexOf(p) < 0
  const { recent, foldedHeadingsByPath: folds } = getState()
  const kept = recent.filter(p => !removed(p))
  const removedFolds = Object.keys(folds).filter(removed)
  for (const key of removedFolds) delete folds[key]
  if (kept.length !== recent.length) updateRecent(kept)
  else if (removedFolds.length) saveState()
  if (!current || !matches(current)) return renderHome()
  if (keepDirty && editor.isDirty()) {
    editor.observeDiskContent(current, null)
    return
  }
  // Never autosave a document back to a path that has just been deleted.
  editor.clear()
  runtime.currentFile = null
  if (next) {
    const opened = await openFileNow(next.path)
    if (!opened && !editor.currentPath && tabs.count) closeFileUi(true)
  } else closeFileUi()
}

async function newFileAction(dirOverride?: string) {
  if (libraryLoads || choosingFolder || choosingFile) return
  if (!runtime.libraryRoot && !await openFolderAction('new-file')) {
    if (document.activeElement === document.body) $('#empty-new-file').focus()
    return
  }
  if (!runtime.libraryRoot) return
  const dir = dirOverride ?? tree.currentDir(runtime.libraryRoot)
  if (!dir) return
  choosingFile = true
  updateLibraryFeedback()
  try { await createNewFile(dir) }
  catch (error) { showDocumentError('无法新建文件', error) }
  finally {
    choosingFile = false
    updateLibraryFeedback()
    if (!runtime.currentFile && document.activeElement === document.body) $('#library-new-file').focus()
  }
}

async function createNewFile(dir: string) {
  const p = await window.mdr.saveNewFile(dir, '未命名.md')
  if (!p) return
  const conflict = await window.mdr.writeFile(p, `# ${stripMdExt(p)}\n\n`, null)
  if (conflict) throw new Error('该位置已有文件，请选择新的文件名')
  await tree.refresh()
  await openFile(p)
}

// ---------------- breadcrumb / recent / back-to-top ----------------

function updateBreadcrumb() {
  const bc = $('#breadcrumb')
  const cur = runtime.currentFile
  const root = runtime.libraryRoot
  bc.replaceChildren()
  if (!cur || !root || !isInLibrary(cur, root)) return
  // The active tab already names this file. Only include navigable ancestors.
  const dirs = cur.slice(root === '/' ? 1 : root.length + 1).split('/').slice(0, -1)
  let parent = root === '/' ? '' : root
  for (const segment of dirs) {
    const folder = parent + '/' + segment
    parent = folder
    if (bc.childElementCount) bc.append(element('span', '/', 'crumb-sep'))
    const btn = element('button', segment, 'crumb')
    btn.title = folder
    btn.addEventListener('click', () => revealFolderInTree(folder))
    bc.append(btn)
  }
}

function revealFolderInTree(folder: string) {
  if (!runtime.libraryRoot) return
  if (sidebar.classList.contains('pane-collapsed')) togglePane('sidebar')
  const parts = folder.slice(runtime.libraryRoot.length).split('/').filter(Boolean)
  const set = new Set(getState().expandedDirs)
  let acc = runtime.libraryRoot === '/' ? '' : runtime.libraryRoot
  for (const p of parts) {
    acc += '/' + p
    set.add(acc)
  }
  getState().expandedDirs = [...set]
  setSidebarTab('files')
  const filter = $('#tree-filter-input') as HTMLInputElement
  filter.value = ''
  tree.setFilter('')
  tree.flash(folder)
}

function setSidebarTab(tab: 'files' | 'recent' | 'tags') {
  getState().sidebarTab = tab
  saveState()
  $('#tab-files').classList.toggle('active', tab === 'files')
  $('#tab-recent').classList.toggle('active', tab === 'recent')
  $('#tab-tags').classList.toggle('active', tab === 'tags')
  $('#tab-files').setAttribute('aria-pressed', String(tab === 'files'))
  $('#tab-recent').setAttribute('aria-pressed', String(tab === 'recent'))
  $('#tab-tags').setAttribute('aria-pressed', String(tab === 'tags'))
  treeHost.style.display = tab === 'files' ? '' : 'none'
  $('#tree-filter').classList.toggle('hidden', tab !== 'files')
  $('#recent-list').classList.toggle('visible', tab === 'recent')
  $('#tag-list').classList.toggle('visible', tab === 'tags')
  if (tab === 'recent') renderRecent()
  else clearTimeout(recentDayTimer)
  if (tab === 'tags') void renderTags()
}

function updateRecent(paths: string[], rename?: (path: string) => string | null) {
  const state = getState()
  Object.assign(state, recentHistory(paths, state.recentOpenedAt, rename))
  saveState()
  if (state.sidebarTab === 'recent') renderRecent(rename)
}

// Keep keyboard focus on the same document when it moves to the top of the list.
// Its absolute path must stay out of the DOM, including tooltips.
const recentPaths = new WeakMap<Element, string>()
let recentDayTimer: number | undefined
function renderRecent(rename?: (path: string) => string | null) {
  const host = $('#recent-list')
  const prior = document.activeElement && recentPaths.get(document.activeElement)
  const focused = prior && (rename?.(prior) ?? prior)
  let restore = $('#tab-recent')
  const { recent, recentOpenedAt } = getState()
  const documents = recentDocuments(recent, runtime.libraryRoot, recentLibraryRoots())
  const now = new Date()
  const groups = recentGroups(documents, recentOpenedAt, now)
  clearTimeout(recentDayTimer)
  if (groups.size > 1) {
    const midnight = new Date(now).setHours(24, 0, 0, 0)
    recentDayTimer = window.setTimeout(renderRecent, midnight - now.getTime())
  }
  host.replaceChildren()
  if (!documents.length) host.append(element('div', '暂无最近文件', 'recent-empty'))
  for (const [day, entries] of groups) {
    if (groups.size > 1) host.append(element('h3', day, 'recent-day'))
    for (const { path, name, directory, label } of entries) {
      const item = element('button', '', 'recent-item')
      item.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-file"/></svg>'
      item.append(element('span', name, 'ri-name'), element('span', directory, 'ri-dir'))
      item.setAttribute('aria-label', label)
      if (path === runtime.currentFile) item.setAttribute('aria-current', 'page')
      item.onclick = e => openRecentDocument(path, e.metaKey || e.ctrlKey)
      recentPaths.set(item, path)
      if (path === focused) restore = item
      host.append(item)
    }
  }
  if (focused) restore.focus()
}

/** 标签面板：聚合标签 → 点击展开该标签下的文档 */
let tagRequest = 0
let activeTag: string | undefined
const tagFilePaths = new WeakMap<Element, string>()

function refreshTags() {
  if (getState().sidebarTab === 'tags') return renderTags(activeTag)
}

async function renderTags(selectedTag?: string, restoreTag?: string) {
  const request = ++tagRequest
  activeTag = selectedTag
  const host = $('#tag-list')
  const root = runtime.libraryRoot
  const [tags, files] = await Promise.all([
    window.mdr.indexTags().catch(() => null),
    selectedTag ? window.mdr.indexFilesByTag(selectedTag).catch(() => []) : [],
  ])
  if (request !== tagRequest || root !== runtime.libraryRoot) return
  const expanded = new Set([...host.querySelectorAll<HTMLElement>('details[open] > summary > [data-tag]')].map(el => el.dataset.tag))
  const focused = document.activeElement
  const priorFile = focused && tagFilePaths.get(focused)
  const priorTag = focused instanceof HTMLElement && host.contains(focused) ? focused.dataset.tag : undefined
  if (selectedTag && !tags?.some(entry => entry.tag === selectedTag)) activeTag = selectedTag = undefined
  host.replaceChildren()
  if (!tags?.length) {
    const empty = document.createElement('div')
    empty.className = 'recent-empty'
    empty.textContent = '暂无标签（在文档里写 #标签 或 frontmatter tags）'
    host.appendChild(empty)
    return
  }
  if (!selectedTag) {
    const header = element('div', '', 'tag-header')
    const rename = element('button', '', 'tag-rename')
    rename.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-edit"/></svg>批量改名'
    rename.onclick = () => openTagRename(documentTools)
    header.append(element('span', '全部标签'), rename)
    host.append(header)

    const children = new Map<string, typeof tags>()
    for (const entry of tags) {
      const prefix = entry.tag.slice(0, entry.tag.lastIndexOf('/') + 1)
      const group = children.get(prefix)
      if (group) group.push(entry)
      else children.set(prefix, [entry])
    }
    const draw = (prefix: string, parent: HTMLElement) => {
      const group = children.get(prefix) ?? []
      for (const { tag, count } of group.sort((a, b) => a.tag.localeCompare(b.tag))) {
        const item = element('button', '', 'tag-item')
        item.dataset.tag = tag
        item.setAttribute('aria-label', `${tag}，${count} 篇文档`)
        const hash = element('span', '#', 'tg-hash')
        hash.setAttribute('aria-hidden', 'true')
        item.append(hash, element('span', tag.slice(prefix.length), 'tg-name'), element('span', String(count), 'tg-count'))
        item.onclick = event => {
          event.preventDefault() // Only the disclosure toggles the nested tags.
          void renderTags(tag)
        }
        if (!children.has(tag + '/')) {
          parent.append(item)
          continue
        }
        const details = element('details')
        const summary = element('summary')
        summary.setAttribute('aria-label', `${tag} 的子标签`)
        summary.append(item)
        details.append(summary)
        if (expanded.has(tag) || restoreTag?.startsWith(tag + '/')) details.open = true
        draw(tag + '/', details)
        parent.append(details)
      }
    }
    draw('', host)
    restoreTag ??= priorTag
    if (restoreTag && document.activeElement === document.body) {
      host.querySelector<HTMLButtonElement>(`[data-tag="${CSS.escape(restoreTag)}"]`)?.focus()
    }
    return
  }
  // selected: back button + files under this tag
  const back = element('button', '‹ 全部标签', 'tag-back')
  back.onclick = () => void renderTags(undefined, selectedTag)
  const header = element('div', '', 'tag-header')
  const filter = element('span', '#' + selectedTag, 'tag-filter-name')
  filter.title = '#' + selectedTag
  header.append(back, filter, element('span', String(files.length), 'tg-count'))
  host.append(header)
  if (document.activeElement === document.body && !priorFile) back.focus()
  if (!files.length) {
    const empty = document.createElement('div')
    empty.className = 'recent-empty'
    empty.textContent = '该标签下暂无文档'
    host.appendChild(empty)
    return
  }
  for (const p of files) {
    const item = element('button', '', 'tagfile-item')
    const name = p.split('/').pop() ?? p
    const dir = root && p.startsWith(root + '/') ? p.slice(root.length + 1, p.lastIndexOf('/')) : ''
    item.append(element('span', name, 'ri-name'), element('span', dir, 'ri-dir'))
    tagFilePaths.set(item, p)
    item.addEventListener('click', (e) => void openFile(p, e.metaKey || e.ctrlKey ? { newTab: true } : undefined))
    host.appendChild(item)
    if (p === priorFile) item.focus()
  }
  if (priorFile && document.activeElement === document.body) back.focus()
}

function setupBackToTop() {
  const btn = $('#back-top')
  previewScroll.addEventListener(
    'scroll',
    () => btn.classList.toggle('show', previewScroll.scrollTop > 500),
    { passive: true },
  )
  btn.addEventListener('click', () => jumpInPreview(previewScroll))
}

// ---------------- wiring ----------------

/** wikilink 锚点 → 源码行号（匹配标题文本） */
function findHeadingLine(path: string, anchor: string): number | undefined {
  const content = editor.getContent()
  if (!content || editor.currentPath !== path) return undefined
  const re = new RegExp('^#{1,6}\\s+' + anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'm')
  const m = re.exec(content)
  if (!m) return undefined
  return content.slice(0, m.index).split('\n').length
}

function jumpToLine(line: number) {
  const els = Array.from(preview.querySelectorAll<HTMLElement>('[data-source-line]'))
  const el = els.find((e) => Number(e.dataset.sourceLine) >= line)
  el?.scrollIntoView({ block: 'start' })
  editor.scrollToLine(line)
}

let positionPanes: ReturnType<typeof setupSync> = position => position()

async function openSearchResult(hit: SearchMatch, newTab = false) {
  if (!await openFile(hit.path, { newTab, line: hit.range ? undefined : hit.line })) return
  if (!hit.range || editor.currentPath !== hit.path || !editor.view) return
  const view = editor.view, doc = view.state.doc
  try {
    await verifySearchRevision(doc.toString(), hit.range.revision)
    if (editor.currentPath !== hit.path) return
    if (view.state.doc !== doc) throw new Error('文档自搜索后已有修改，请重新搜索。')
    if (!getState().collapsed.preview) {
      cancelPendingPreview()
      await ensurePreview(previewScroll, preview, editor.getContent(), hit.path)
    }
    if (editor.currentPath !== hit.path) return
    if (view.state.doc !== doc) throw new Error('文档自搜索后已有修改，请重新搜索。')
    positionPanes(() => revealSearchResult(hit, view, preview, previewScroll, () => {
      if (getState().collapsed.editor) togglePane('editor')
    }))
  } catch (error) { showDocumentError('无法定位搜索结果', error) }
}

function applyFontScale(scale: number) {
  const s = getState()
  s.fontScale = Math.min(1.6, Math.max(0.8, Math.round(scale * 100) / 100))
  saveState()
  document.documentElement.style.setProperty('--font-scale', String(s.fontScale))
}

function zoomFont(delta: number) {
  applyFontScale(getState().fontScale + delta)
}

function paletteOpts(newTab = false) {
  return {
    listFiles: () => window.mdr.listFiles(),
    searchText: (q: string, isRegex?: boolean) => window.mdr.searchText(q, isRegex),
    recent: () => getState().recent,
    libraryRoot: () => runtime.libraryRoot,
    onOpenFile: (p: string) => openRecentDocument(p, newTab),
    onOpenHit: (hit: SearchMatch) => void openSearchResult(hit, newTab),
  }
}

function openPaletteFor(mode: 'files' | 'search', newTab = false) {
  if (!runtime.libraryRoot) return
  openPalette(mode, paletteOpts(newTab))
}

let exporting = false
async function exportTo(kind: 'pdf' | 'html', target: string, file = runtime.currentFile) {
  if (!file || exporting) return
  if (runtime.currentFile !== file) {
    showDocumentError('导出已取消', '文档已切换，请重新选择要导出的文档。')
    return
  }
  exporting = true
  const text = editor.getContent()
  const checkDocument = () => {
    if (runtime.currentFile !== file || editor.getContent() !== text) throw new Error('文档已切换或正文已更改，请重新导出。')
  }
  const status = element('span', '正在准备导出…')
  status.setAttribute('role', 'status')
  $('#statusbar').append(status)
  try {
    cancelPendingPreview()
    let frame = await snapshotForExport(previewScroll, preview, text, file, false)
    checkDocument()
    while (frame.problem) {
      const choice = await chooseDiagramFallback(frame.problem)
      if (choice === 'cancel') return
      checkDocument()
      if (choice === 'source') break
      frame = await snapshotForExport(previewScroll, preview, text, file, true)
      checkDocument()
    }
    const html = await buildStandaloneHtml(frame.snapshot, file, kind)
    checkDocument()
    if (kind === 'html') {
      await window.mdr.writeFile(target, html)
    } else {
      const r = await window.mdr.exportPdf(html, target)
      if (!r.ok) throw new Error(r.error ?? '无法生成 PDF')
    }
    window.mdr.reveal(target)
  } catch (err) {
    showDocumentError('导出未完成', err)
  } finally {
    status.remove()
    exporting = false
  }
}

/** pick an image (or use the given src), copy it into assets, reference it at the cursor */
async function insertImageFrom(srcOverride?: string) {
  const cur = runtime.currentFile
  if (!cur) return
  const src = srcOverride ?? (await window.mdr.pickImage())
  if (!src) return
  const dir = cur.slice(0, cur.lastIndexOf('/'))
  const dest = await window.mdr.copyImage(src, `${dir}/assets`)
  if (!dest) {
    void window.mdr.confirm({ title: '插入失败', message: '图片复制失败', okLabel: '知道了' })
    return
  }
  if (runtime.currentFile !== cur) return
  editor.insertImageAtCursor(`assets/${dest.split('/').pop()}`)
}

async function exportCurrent(kind: 'pdf' | 'html') {
  const file = runtime.currentFile
  if (!file || exporting) return
  const name = exportName(file)
  const ext = kind === 'pdf' ? 'pdf' : 'html'
  const target = await window.mdr.saveExportPath(`${name}.${ext}`, ext)
  if (!target) return
  await exportTo(kind, target, file)
}

async function closeLibrary() {
  await serializeNavigation(async () => {
    editor.setMutationLocked(true)
    try {
      await saveAllDocuments()
      rememberCurrentWorkspace()
      await window.mdr.closeLibrary()
      runtime.libraryRoot = null
      session.libraryRoot = null
      closeFileUi()
      tree.load([], true)
      const filterInput = $('#tree-filter-input') as HTMLInputElement
      filterInput.value = ''
      setLibraryName(null)
      libraryFailure = null
      updateLibraryFeedback()
      applyLayout()
    } catch (error) { showDocumentError('保存失败，书库仍保持打开', error) }
    finally { editor.setMutationLocked(false) }
  })
}

const documentTools: DocumentToolsContext = {
  selection: () => editor.sourceSelection(),
  selectionRect: () => editor.view?.coordsAtPos(editor.sourceSelection().to) ?? null,
  open: (path, line) => openFile(path, { line }),
  edit: (path, expected, next) => serializeNavigation(async () => {
    if (editor.currentPath !== path || editor.getContent() !== expected) throw new Error('文档已变化，请重新打开工具')
    await captureCurrentDocument()
    if (editor.currentPath !== path || editor.getContent() !== expected) throw new Error('文档已变化，请重新打开工具')
    editor.replaceContent(next)
    await captureCurrentDocument()
    if (editor.currentPath !== path) return
    // The editor may have rendered during the save. Replacing the same DOM drops native selections.
    cancelPendingPreview()
    await ensurePreview(previewScroll, preview, editor.getContent(), path)
  }),
  path: () => runtime.currentFile, root: () => runtime.libraryRoot, content: () => editor.getContent(),
  save: () => serializeNavigation(saveAllDocuments),
  mutate: (operation, paths) => serializeNavigation(async () => {
    editor.setMutationLocked(true)
    try {
      await saveAllDocuments()
      const result = await operation()
      for (const path of paths) tabs.invalidate(path)
      if (runtime.currentFile && paths.includes(runtime.currentFile)) await openFileNow(runtime.currentFile)
      await tree.refresh()
      await refreshTags()
      void refreshBacklinks(runtime.currentFile)
      return result
    } finally { editor.setMutationLocked(false) }
  }),
}

function registerBuiltinCommands() {
  registerCommand({ id: 'reading-settings', title: '阅读排版：字体、行距、宽度与留白…', run: openReadingSettings })
  registerCommand({ id: 'recent-libraries', title: '最近书库与切换…', run: showRecentLibraries })
  registerCommand({ id: 'workspace-layouts', title: '阅读与写作布局…', run: () => openLayouts(switchLayout) })
  registerCommand({ id: 'edit-image', title: '图片尺寸与文字…', run: () => openMedia(documentTools, true), when: () => !!runtime.currentFile })
  registerCommand({ id: 'edit-link', title: '链接文字与地址…', run: () => openMedia(documentTools, false), when: () => !!runtime.currentFile })
  registerCommand({ id: 'insert-toc', title: '插入正文目录 [TOC]', run: async () => { const file=runtime.currentFile; if(!file)return; const text=editor.getContent(),sel=editor.sourceSelection(); await documentTools.edit(file,text,text.slice(0,sel.from)+'\n\n[TOC]\n\n'+text.slice(sel.to)) }, when: () => !!runtime.currentFile })
  registerCommand({ id: 'edit-table', title: '表格行列与对齐…', run: () => openTable(documentTools), when: () => !!runtime.currentFile })
  registerCommand({ id: 'daily-note', title: '打开今日笔记', run: () => openDaily(documentTools), when: () => !!runtime.libraryRoot })
  registerCommand({ id: 'daily-settings', title: '每日笔记设置…', run: () => openDaily(documentTools, true) })
  registerCommand({ id: 'templates', title: '文档模板…', run: () => openTemplates(documentTools) })
  registerCommand({ id: 'rename-tag', title: '标签批量改名…', run: () => openTagRename(documentTools), when: () => !!runtime.libraryRoot })
  registerCommand({ id: 'advanced-search', title: '书库搜索与替换…', run: () => openAdvancedSearch(documentTools, openSearchResult), when: () => !!runtime.libraryRoot })
  registerCommand({ id: 'document-tools', title: '创作与知识工具…', run: openDocumentTools })
  registerCommand({ id: 'model-settings', title: '模型连接（应用基础能力）…', run: () => openServiceSettings('model') })
  registerCommand({ id: 'diagram-settings', title: '图表服务…', run: () => openServiceSettings('diagram') })
  registerCommand({ id: 'document-properties', title: '文档属性…', run: () => openProperties(documentTools), when: () => !!runtime.currentFile })
  registerCommand({ id: 'document-history', title: '文档历史与恢复…', run: () => openHistory(documentTools), when: () => !!runtime.currentFile })
  // 文件
  registerCommand({ id: 'open-file', title: '打开文件…', run: () => void openFileAction() })
  registerCommand({ id: 'open-folder', title: '打开文件夹…', run: () => void openFolderAction() })
  registerCommand({ id: 'new-file', title: '新建文件', run: () => void newFileAction() })
  registerCommand({ id: 'save', title: '保存', run: () => void serializeNavigation(saveAllDocuments).catch(error => showDocumentError('保存失败', error)) })
  registerCommand({ id: 'close-library', title: '关闭书库', run: () => void closeLibrary() })
  registerCommand({ id: 'new-tab', title: '新标签页打开文件…', run: () => openPaletteFor('files', true), when: () => !!runtime.libraryRoot })
  registerCommand({ id: 'close-tab', title: '关闭标签页', run: () => void closeTabUi(tabs.activeIndex), when: () => tabs.count > 0 })
  registerCommand({ id: 'go-home', title: '回到首页', run: () => void goHomeUi(), when: () => tabs.count > 0 || !!runtime.currentFile })
  registerCommand({ id: 'quick-switch', title: '快速切换文件', run: () => openPaletteFor('files'), when: () => !!runtime.libraryRoot })
  registerCommand({ id: 'plugins', title: '插件中心…', run: () => openPluginCenter() })
  registerCommand({ id: 'search', title: '在书库中搜索', run: () => openAdvancedSearch(documentTools, openSearchResult), when: () => !!runtime.libraryRoot })
  registerCommand({ id: 'export-pdf', title: '导出为 PDF…', run: () => void exportCurrent('pdf'), when: () => !!runtime.currentFile })
  registerCommand({ id: 'export-html', title: '导出为 HTML…', run: () => void exportCurrent('html'), when: () => !!runtime.currentFile })
  registerCommand({ id: 'insert-image', title: '插入图片…', run: () => void insertImageFrom(), when: () => !!runtime.currentFile })
  // 面板
  registerCommand({ id: 'toggle-sidebar', title: '切换书库栏', run: () => togglePane('sidebar') })
  registerCommand({ id: 'toggle-editor', title: '切换编辑面板', run: () => togglePane('editor') })
  registerCommand({ id: 'toggle-preview', title: '切换预览面板', run: () => togglePane('preview') })
  registerCommand({ id: 'toggle-outline', title: '切换大纲', run: () => togglePane('outline') })
  registerCommand({ id: 'toggle-backlink', title: '切换反向链接', run: () => togglePane('backlink') })
  // 主题与字号
  for (const { id, label } of themes) {
    registerCommand({ id: 'theme-' + id, title: label + '主题', run: () => setTheme(id) })
  }
  registerCommand({ id: 'zoom-in', title: '放大字号', run: () => zoomFont(0.1) })
  registerCommand({ id: 'zoom-out', title: '缩小字号', run: () => zoomFont(-0.1) })
  registerCommand({ id: 'zoom-reset', title: '重置字号', run: () => applyFontScale(1) })
  // 格式
  registerCommand({ id: 'fmt-bold', title: '加粗', run: () => editor.toggleBold() })
  registerCommand({ id: 'fmt-italic', title: '斜体', run: () => editor.toggleItalic() })
  registerCommand({ id: 'fmt-code', title: '行内代码', run: () => editor.toggleInlineCode() })
  registerCommand({ id: 'fmt-codeblock', title: '代码块', run: () => editor.toggleCodeBlock() })
  registerCommand({ id: 'fmt-link', title: '链接', run: () => editor.insertLink() })
  // 专注与打字机
  registerCommand({ id: 'toggle-focus', title: '专注模式', run: () => { toggleFocusMode(); editor.setTypewriter(getState().typewriter) } })
  registerCommand({ id: 'toggle-typewriter', title: '打字机滚动', run: () => { toggleTypewriter(); editor.setTypewriter(getState().typewriter) } })
}

function setupAppSettings() {
  setupPreferenceFeedback()
  const trigger = $('#btn-settings'), popover = $('#app-settings')
  setupAppearancePicker(popover, change => positionPanes(() => keepReadingPosition(change), true))
  for (const panel of document.querySelectorAll<HTMLElement>('.settings-popover')) {
    const isReading = panel.id === 'reading-settings'
    const reading = $('#btn-reading-settings')
    const align = () => {
      const anchor = (isReading && !reading.hidden ? reading : trigger).getBoundingClientRect()
      const top = anchor.bottom + 6
      panel.style.setProperty('--settings-top', `${top}px`)
      if (!isReading) {
        panel.style.setProperty('--settings-right', `${innerWidth - anchor.right}px`)
        return
      }

      // Centre on the invoker, nudging right only as far as the rendered
      // column requires. The editor is never a landing spot for this menu.
      const page = previewScroll.getBoundingClientRect()
      const centre = anchor.left + anchor.width / 2
      const gap = 8
      const sideWidth = parseFloat(getComputedStyle(panel).getPropertyValue('--reading-side-width'))
      const columnEnd = runtime.currentFile && page.width ? preview.getBoundingClientRect().right + gap : 0
      const above = columnEnd > 0 && (columnEnd > centre || columnEnd + sideWidth + gap > innerWidth)
      panel.classList.toggle('above-preview', above)
      const preferred = innerWidth - centre
      panel.style.setProperty('--settings-right', above
        ? `calc(${preferred}px - var(--settings-width) / 2)`
        : `${Math.min(preferred - sideWidth / 2, innerWidth - columnEnd - sideWidth)}px`)

      // Leave the line width intact while adjusting it. Reserve only the
      // height below the tabs/heading, including in the immersive layout.
      const originalTop = page.top - parseFloat(getComputedStyle(previewScroll).marginTop)
      previewScroll.style.marginTop = above ? `${Math.max(0, top + panel.offsetHeight + gap - originalTop)}px` : ''
    }
    // Changing the panel layout also resizes the scroller. Write in the
    // next frame, outside ResizeObserver delivery, and leave the slider
    // under the pointer until a width drag commits.
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!panel.querySelector('#reading-width:active')) align()
      })
    })
    if (isReading) $('#reading-width').addEventListener('change', () => {
      if (panel.matches(':popover-open')) align()
    })
    panel.addEventListener('beforetoggle', event => {
      if (event.newState === 'closed') {
        observer.disconnect()
        cancelAnimationFrame(frame)
        frame = 0
        if (isReading) previewScroll.style.marginTop = ''
        return
      }
      align()
      observer.observe($('#titlebar'))
      if (isReading) {
        observer.observe(panel)
        observer.observe(preview)
        observer.observe(previewPane)
        observer.observe(sidebar)
      }
    })
  }
  const open = (showDialog: () => void) => {
    popover.hidePopover()
    trigger.focus()
    showDialog()
  }
  $('#settings-reading').onclick = () => open(openReadingSettings)
  $('#btn-model-settings').onclick = () => open(() => openServiceSettings('model'))
  $('#btn-diagram-settings').onclick = () => open(() => openServiceSettings('diagram'))
}

function setTabStop(current: HTMLButtonElement | undefined) {
  for (const button of toolbarButtons) button.tabIndex = button === current ? 0 : -1
}

function updateToolbar() {
  const hasDocument = !!runtime.currentFile
  const view = hasDocument ? 'document' : runtime.libraryRoot ? 'library' : 'welcome'
  // Keep file actions available when the library is hidden, including
  // temporary responsive collapses that aren't persisted in UI preferences.
  const files = $('#btn-file-menu')
  const hideFiles = !hasDocument || !sidebar.inert
  if (toolbar.dataset.view === view && files.hidden === hideFiles) return
  const fileMenu = $('#file-menu')
  if (fileMenu.matches(':popover-open')) fileMenu.hidePopover()
  toolbar.dataset.view = view
  files.hidden = hideFiles
  for (const id of ['btn-home', 'btn-layout-menu', 'btn-reading-settings']) {
    $('#' + id).hidden = !hasDocument
  }
  $('#btn-tools').hidden = view === 'welcome'
  $('#toolbar .tb-sep').hidden = !hasDocument
  $('#settings-reading').hidden = hasDocument
  if (!hasDocument) {
    if ($('#layout-menu').matches(':popover-open')) $('#layout-menu').hidePopover()
  }
  // Keep one tab stop even when the previously selected action disappears.
  const visible = toolbarButtons.filter(button => !button.hidden)
  setTabStop(visible.find(button => button === document.activeElement) ?? visible[0])
}

function setupToolbarNavigation() {
  updateToolbar()
  toolbar.addEventListener('focusin', event => {
    if (event.target instanceof HTMLButtonElement) setTabStop(event.target)
  })
  toolbar.addEventListener('keydown', event => {
    if (!(event.target instanceof HTMLButtonElement) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const enabled = toolbarButtons.filter(button => !button.disabled && button.getClientRects().length)
    let index = enabled.indexOf(event.target)
    if (index === -1) return
    switch (event.key) {
      case 'ArrowLeft': index = (index - 1 + enabled.length) % enabled.length; break
      case 'ArrowRight': index = (index + 1) % enabled.length; break
      case 'Home': index = 0; break
      case 'End': index = enabled.length - 1; break
      default: return
    }
    event.preventDefault()
    enabled[index].focus()
  })
}

function setupActions() {
  setupToolbarNavigation()
  setupLayoutMenu(switchLayout, () => openLayouts(switchLayout))
  $('#btn-toggle-backlink').onclick = () => togglePane('backlink')
  setupRailButtons('right-rail', showRightRail)
  setupRailButtons('sidebar', () => runCommand('toggle-sidebar'))
  for (const id of ['library-switch', 'empty-switch-library', 'home-switch-library']) $('#'+id).addEventListener('click', showRecentLibraries)
  setupAppSettings()
  setupReadingSettings(change => positionPanes(() => keepReadingPosition(() => {
    change()
    // Paper margins also bound how wide the chat divider can move.
    if (chatPane) applyLayout()
  }), true))
  $('#btn-tools').addEventListener('click', openDocumentTools)
  // 工具栏与空状态按钮统一走命令分发
  $('#btn-open-folder').addEventListener('click', () => runCommand('open-folder'))
  $('#btn-open-file').addEventListener('click', () => runCommand('open-file'))
  $('#btn-home').addEventListener('click', () => runCommand('go-home'))
  $('#btn-new-file').addEventListener('click', () => runCommand('new-file'))
  $('#empty-new-file').addEventListener('click', () => runCommand('new-file'))
  $('#empty-open-folder').addEventListener('click', () => runCommand('open-folder'))
  $('#empty-open-file').addEventListener('click', () => runCommand('open-file'))
  $('#library-open-file').addEventListener('click', () => runCommand('open-file'))
  $('#library-new-file').addEventListener('click', () => runCommand('new-file'))
  $('#btn-toggle-sidebar').addEventListener('click', () => runCommand('toggle-sidebar'))
  $('#btn-toggle-editor').addEventListener('click', () => runCommand('toggle-editor'))
  $('#btn-toggle-preview').addEventListener('click', () => runCommand('toggle-preview'))
  $('#btn-toggle-outline').addEventListener('click', () => runCommand('toggle-outline'))
  $('#save-retry').addEventListener('click', () => runCommand('save'))

  // 菜单 / Dock 菜单动作 → 命令注册表；open-path:<path> 为系统文件打开的专用通道
  window.mdr.onMenu((action) => {
    // Native menu clicks bypass light dismissal. Both overlays render below
    // the browser's top layer and need to capture the restored toolbar focus.
    if (action === 'plugins' || action === 'check-updates') {
      document.querySelector<HTMLElement>('.settings-popover:popover-open, #file-menu:popover-open, #layout-menu:popover-open')?.hidePopover()
    }
    if (runCommand(action)) return
    if (action.startsWith('open-path:')) {
      const p = action.slice('open-path:'.length)
      void openFile(p)
    }
  })
}

function updateSaveStatus(dirty: boolean, message = dirty ? '● 未保存' : '已保存') {
  if (saveStateEl.textContent !== message) saveStateEl.textContent = message
  saveStateEl.classList.toggle('dirty', dirty)
  saveStateEl.classList.remove('failed')
  $('#save-retry').hidden = true
}

function setupEditorCallbacks() {
  editor.onDirtyChange = (d) => {
    const current = editor.currentPath
    const tab = current ? tabs.get(tabs.indexOf(current)) : null
    if (tab) tab.dirty = d
    renderTabs()
    updateSaveStatus(d)
    const name = runtime.currentFile?.split('/').pop() ?? ''
    document.title = `${d ? '● ' : ''}${name} — 墨页 · Inkleaf`
    void window.mdr.setWindowEdited(d && !!runtime.currentFile)
  }
  editor.onSlowSave = () => updateSaveStatus(true, '保存中…')
  editor.onSaveError = (error) => {
    const conflict = error instanceof SaveConflict
    saveStateEl.textContent = conflict ? '● 文件发生变化，自动保存已暂停' : '● 保存失败，编辑仍已保留'
    $('#save-retry').textContent = conflict ? '处理冲突…' : '重试保存'
    saveStateEl.classList.add('failed')
    $('#save-retry').hidden = false
    renderTabs()
  }
  editor.onStatsChange = (count, position) => {
    $('#character-count').textContent = count
    $('#cursor-position').textContent = position ?? ''
  }
  editor.onDocChanged = () => {
    cancelPendingPreview()
    // larger documents get a longer debounce so typing stays ahead of rendering
    const size = editor.getContent().length
    const delay = size > 100_000 ? 600 : size > 30_000 ? 400 : 250
    renderTimer = window.setTimeout(async () => {
      renderTimer = null
      await renderPreview(previewScroll, preview, editor.getContent(), runtime.currentFile)
    }, delay)
  }
  setTaskToggleHandler((line, checked) => editor.toggleTaskAtLine(line, checked))
}

function setupPreviewScroll() {
  editor.onScroll(() => editorPane.classList.toggle('scrolled', (editor.view?.scrollDOM.scrollTop ?? 0) > 0))
  const progress = $('#reading-progress')
  const meter = progress.querySelector('progress')!
  const percent = progress.querySelector('span')!
  const update = () => {
    previewPane.classList.toggle('scrolled', previewScroll.scrollTop > 0)
    outline.updateActiveHeading()
    const range = previewScroll.scrollHeight - previewScroll.clientHeight
    const hidden = !runtime.currentFile || !previewScroll.clientHeight || range <= 1
    if (progress.hidden !== hidden) progress.hidden = hidden
    if (hidden) return
    const value = Math.max(0, Math.min(100, Math.round(previewScroll.scrollTop / range * 100)))
    if (meter.value !== value) {
      meter.value = value
      percent.textContent = value + '%'
    }
  }
  const observer = new ResizeObserver(update)
  observer.observe(previewScroll)
  observer.observe(preview)
  onPreviewRendered(update)
  previewScroll.addEventListener(
    'scroll',
    () => {
      update()
      const path = runtime.currentFile
      if (path && previewScroll.clientHeight) {
        if (scrollSaveTimer) clearTimeout(scrollSaveTimer)
        const top = previewScroll.scrollTop
        scrollSaveTimer = window.setTimeout(() => {
          if (path !== runtime.currentFile) return
          getState().scrollByPath[path] = top
          saveState()
        }, 400)
      }
    },
    { passive: true },
  )
  setupBackToTop()
}

let fsTimer: number | null = null
const fsEvents = new Map<string, { event: string; path: string }>()
function setupFsWatch() {
  window.mdr.onFsEvent((ev) => {
    if (ev.event === 'watch-error') {
      // Setup can fail before the pending openLibrary IPC returns its tree.
      void serializeNavigation(async () => {
        if (ev.path === runtime.libraryRoot) $('#library-watch-warning').hidden = false
      })
      return
    }
    if (ev.event === 'index') {
      if (!isInLibrary(ev.path)) return
      // A save already owns the current editor state. Do not queue disk reads
      // or a directory scan just to reflect its tags and references.
      void refreshTags()
      if (ev.path !== runtime.libraryRoot) void refreshBacklinks(runtime.currentFile)
      return
    }
    fsEvents.set(ev.path, ev)
    if (fsTimer) clearTimeout(fsTimer)
    fsTimer = window.setTimeout(() => {
      fsTimer = null
      const pending = [...fsEvents.values()]
      fsEvents.clear()
      // The index is already up to date. A slow directory refresh must not
      // hold back tag counts or the results of the current filter.
      void refreshTags()
      void serializeNavigation(async () => {
        if (runtime.libraryRoot) await tree.refresh()
        for (const event of pending) {
          if (event.event === 'unlink' || event.event === 'unlinkDir') {
            await removeDeletedDocuments(event.path, event.event === 'unlinkDir', true)
            continue
          }
          if (event.event !== 'change' && event.event !== 'add') continue
          const tab = tabs.get(tabs.indexOf(event.path))
          if (!tab) continue
          if (editor.currentPath !== event.path) { tabs.invalidate(event.path); continue }
          try {
            const content = await waitForNavigationRead(() => window.mdr.readFile(event.path))
            if (content === null) return
            if (editor.currentPath !== event.path) continue
            if (editor.isDirty()) { editor.observeDiskContent(event.path, content); continue }
            if (editor.getContent() === content) continue
            const scroll = previewScroll.scrollTop
            editor.openFile(event.path, content)
            tab.diskContent = content
            tab.stale = false
            tabs.capturePath(event.path, editor.exportState(), scroll, false)
            await renderPreview(previewScroll, preview, content, event.path)
            previewScroll.scrollTop = scroll
          } catch { /* A later unlink event or activation handles a vanished file. */ }
        }
        void refreshBacklinks(runtime.currentFile)
      }).catch(error => showDocumentError('文件变化处理失败', error))
    }, 300)
  })
}

function setupDragDrop() {
  document.addEventListener('dragover', (e) => e.preventDefault())
  document.addEventListener('drop', (e) => {
    e.preventDefault()
    // internal tree drags are handled by the file tree itself
    if ([...(e.dataTransfer?.types ?? [])].includes('application/x-mdr-tree')) return
    const file = e.dataTransfer?.files?.[0]
    if (!file) return
    const path = window.mdr.pathForFile(file)
    const entry = e.dataTransfer?.items?.[0]?.webkitGetAsEntry?.()
    if (entry?.isDirectory) {
      void openLibrary(path)
    } else if (/\.(md|markdown|mdx)$/i.test(path)) {
      void openFile(path)
    } else if (/\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(path) && runtime.currentFile) {
      // drop an image straight into the document
      void insertImageFrom(path)
    }
  })
}

// ---------------- boot ----------------

async function boot() {
  setupPlatformUi()
  setupTooltips()
  onPreviewRendered((container, path) => {
    if (container !== preview || path !== runtime.currentFile) return
    outline.build(path)
  })
  // 内置插件立即激活；外部插件通过沙箱声明注册。
  registerCalloutPlugin()
  foldChat = registerModelPlugin(documentTools, () => {
    const view = editor.view
    if (view && !view.state.selection.main.empty) view.dispatch({ selection: { anchor: view.state.selection.main.head } })
  })
  registerDiagramPlugins(() => { if (runtime.currentFile) void renderPreview(previewScroll, preview, editor.getContent(), runtime.currentFile) })
  void bootPlugins()
  setupPluginCenter()
  let pluginRenderTimer: ReturnType<typeof setTimeout>
  onPluginStateChange(() => {
    clearTimeout(pluginRenderTimer)
    // Wait for activation to settle before rendering newly registered hooks.
    if (pluginSnapshot().some(plugin => plugin.state === 'activating')) return
    // A newer preview already uses these hooks. Replacing it would drop the user's selection.
    const signal = currentPreviewSignal()
    if (!signal) return
    pluginRenderTimer = setTimeout(() => {
      if (!signal.aborted && runtime.currentFile) void renderPreview(previewScroll, preview, editor.getContent(), runtime.currentFile)
    }, 50)
  })
  applyTheme()
  applyFontScale(getState().fontScale)
  editor.mount(editorHost, isDark())
  onThemeChange(() => editor.setDarkTheme(isDark()))

  setupActions()
  registerBuiltinCommands()
  registerBuiltinPanels()
  const resize = (id: string) => ({
    preview(width?: number) {
      const widths = getState().widths
      const tentative = width === undefined ? widths : { ...widths, [id]: width }
      positionPanes(() => keepReadingPosition(() => sizePanes(tentative)))
    },
    commit(width: number) {
      getState().widths[id] = width
      saveState()
      positionPanes(() => keepReadingPosition(applyLayout), true)
    },
  })
  for (const panel of listPanels()) {
    if (panel.sharesWidth) continue
    attachResizer(panel.resizer, panel.widthTarget ?? panel.el, panel, resize(panel.id))
  }
  attachResizer($('#resizer-editor'), editorPane, { min: 240, max: 1400, slot: 'left' }, resize('editor'))
  editor.docNamesProvider = () => window.mdr.indexListNames()
  applyFocusModes()
  editor.setTypewriter(getState().typewriter)
  setupFocusHighlight(previewScroll, preview, editor)
  setupReadingFind(previewScroll, preview)
  setupEditorCallbacks()
  setupUpdater(() => serializeNavigation(saveAllDocuments))
  setupPreviewScroll()
  setupFsWatch()
  setupDragDrop()
  handleLinkClick(previewScroll, preview, (p) => void openFile(p))
  setWikilinkNav((p, anchor) => {
    void openFile(p, anchor ? { anchor } : undefined)
  })
  setBacklinkNav((p, opts) => void openFile(p, opts))
  setupLightbox(preview)

  $('#tab-files').addEventListener('click', () => setSidebarTab('files'))
  $('#tab-recent').addEventListener('click', () => setSidebarTab('recent'))
  $('#tab-tags').addEventListener('click', () => setSidebarTab('tags'))

  // test hook: lets the automated harness open the palette without native menu accelerators
  document.addEventListener('mdr-test-palette', (e) => {
    openPaletteFor((e as CustomEvent).detail?.mode === 'search' ? 'search' : 'files')
  })
  // test hook: export to a fixed path, bypassing the save dialog
  document.addEventListener('mdr-test-export', (e) => {
    void exportTo((e as CustomEvent).detail?.kind === 'html' ? 'html' : 'pdf', (e as CustomEvent).detail?.path ?? '')
  })
  // test hooks: theme & font scale
  document.addEventListener('mdr-test-theme', (e) => {
    const t = (e as CustomEvent).detail?.theme as ThemePref | undefined
    setTheme(t ?? 'auto')
  })
  document.addEventListener('mdr-test-zoom', (e) => {
    applyFontScale(Number((e as CustomEvent).detail?.scale ?? 1) || 1)
  })
  // test hook: insert an image from a fixed path
  document.addEventListener('mdr-test-insert-image', (e) => {
    void insertImageFrom((e as CustomEvent).detail?.src)
  })
  // test hook: dispatch any registered command by id
  document.addEventListener('mdr-test-command', (e) => {
    runCommand(String((e as CustomEvent).detail?.id ?? ''))
  })
  // test hook: type text into the editor at the cursor (drives CM input pipeline)
  document.addEventListener('mdr-test-type', (e) => {
    editor.focus()
    editor.typeText(String((e as CustomEvent).detail?.text ?? ''))
  })
  // test hook: (re)discover external plugins
  document.addEventListener('mdr-test-plugins-init', () => {
    void bootPlugins()
  })
  // test hook: re-render the current preview (plugin enable/disable verification)
  document.addEventListener('mdr-test-rerender', () => {
    void renderPreview(previewScroll, preview, editor.getContent(), runtime.currentFile)
  })

  // Files opened from the system file manager, command line, or recent files.
  window.mdr.onOpenPath((p) => {
    void openFile(p)
  })

  const reflowChat = () => positionPanes(() => keepReadingPosition(applyLayout))
  setupChatWorkspace(editor, reflowChat)
  window.addEventListener('resize', () => chatPane ? reflowChat() : applyLayout())

  positionPanes = setupSync(editor, previewScroll, () => {
    return !editorPane.classList.contains('pane-collapsed') && !previewPane.classList.contains('pane-collapsed')
  })

  tree.onOpenFile = (p, newTab) => void openFile(p, { newTab })
  tree.onCountChange = (count) => {
    const chip = $('#library-count')
    chip.textContent = `${count} 篇`
    chip.hidden = count <= 0
  }
  tree.onCreated = (p) => void openFile(p)
  tree.onMutate = operation => serializeNavigation(async () => {
    editor.setMutationLocked(true)
    try {
      await saveAllDocuments()
      await operation()
    } finally { editor.setMutationLocked(false) }
  })
  tree.onRenamed = ({ oldPath, newPath, isDir }) => {
    const remap = (p: string | null): string | null => {
      if (!p) return null
      if (isDir) {
        if (p.startsWith(oldPath + '/')) return newPath + p.slice(oldPath.length)
        return null
      }
      return p === oldPath ? newPath : null
    }
    const remapped = remap(runtime.currentFile)
    // rename synchronously redraws the tabs and persists the session.
    if (remapped) {
      runtime.currentFile = remapped
      session.lastFile = remapped
    }
    tabs.rename(oldPath, newPath, isDir)
    const folds = getState().foldedHeadingsByPath
    for (const [key, ids] of Object.entries(folds)) {
      const target = remap(key)
      if (!target || target === key) continue
      folds[target] = ids
      delete folds[key]
    }
    if (remapped) {
      outline.build(remapped)
      editor.setPath(remapped)
      tree.markSelected(remapped)
      const name = remapped.split('/').pop() ?? remapped
      fileTitle.textContent = name
      document.title = `${name} — 墨页 · Inkleaf`
      updateBreadcrumb()
    }
    // migrate recent list + remembered scroll positions
    const s = getState()
    const scroll: Record<string, number> = {}
    for (const [k, v] of Object.entries(s.scrollByPath)) {
      scroll[remap(k) ?? k] = v
    }
    s.scrollByPath = scroll
    updateRecent(s.recent, remap)
    renderHome()
  }
  tree.onDeleted = path => removeDeletedDocuments(path, true)

  const filterInput = $('#tree-filter-input') as HTMLInputElement
  filterInput.addEventListener('input', () => tree.setFilter(filterInput.value))
  tree.onSearchLibrary = () => openAdvancedSearch(documentTools, openSearchResult, filterInput.value)

  applyLayout()
  setSidebarTab(getState().sidebarTab)

  const q = new URLSearchParams(location.search)
  if (q.get('test')) {
    const lib = q.get('lib') ?? ''
    await openLibrary(lib)
    if (runtime.libraryRoot) await openFile(`${runtime.libraryRoot}/README.md`)
    window.mdr.rendererReady()
    return
  }

  session = await window.mdr.getSession()
  const savedRoot = session.libraryRoot
  const savedTabs = Array.isArray(session.tabs) ? (session.tabs as string[]).filter((t) => typeof t === 'string') : []
  const savedActiveIndex = typeof session.activeIndex === 'number' ? session.activeIndex : savedTabs.length - 1
  const savedLastFile = session.lastFile
  const savedHome = session.showHome === true
  let restoredLibrary = true
  if (typeof savedRoot === 'string' && savedRoot) {
    restoredLibrary = await openLibrary(savedRoot, { restoreSession: true })
  }
  // 恢复上次会话的标签页集合（懒加载：仅激活页读内容）
  if (restoredLibrary && savedTabs.length) {
    tabs.restorePaths(savedTabs, savedActiveIndex)
    const activePath = tabs.activePath
    if (savedHome) closeFileUi(true)
    else if (activePath) await openFile(activePath)
  } else if (restoredLibrary) {
    if (typeof savedLastFile === 'string' && savedLastFile) {
      await openFile(savedLastFile)
    }
  }
  window.mdr.rendererReady()
}

if (window.mdr.onPrepareUnload) {
  let approved = false
  window.mdr.onPrepareUnload(() => {
    if (preparingUnload) return preparingUnload
    interruptRead?.()
    preparingUnload = serializeNavigation(async () => {
      try {
        editor.setMutationLocked(true)
        if (!await saveBeforeLeaving(saveAllDocuments, tabs.all())) return false
        // The document decision is complete even if local workspace preferences are unreadable.
        try { rememberCurrentWorkspace() }
        catch (error) { console.warn('Could not persist the library layout during close', error) }
        await sessionSave
        approved = true
        return true
      } finally {
        if (!approved) {
          preparingUnload = undefined
          editor.setMutationLocked(false)
        }
      }
    })
    // Keep queued navigation from opening a different document between approval and native unload.
    navigation = preparingUnload.then(allow => allow ? new Promise<void>(() => {}) : undefined, () => {})
    return preparingUnload
  })
  window.addEventListener('beforeunload', event => {
    if (!approved) { event.preventDefault(); event.returnValue = '' }
  })
}

void boot()
