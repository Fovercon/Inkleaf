import { registerBundledPlugin, onPluginStateChange, pluginSnapshot, inheritPluginOptOut } from './pluginRuntime'
import { element } from './toolDialog'
import { liveModelSelection } from './chatReference'
import { placeSelectionSurface, type ModelSelection } from './modelSelection'
import { surfaceButton as button } from './modelSurface'
import { translationPopover } from './translation'
import { modelChatPanel, SelectionConsent } from './modelChat'
import { ChatThread, type QuickQuestion } from './chatThread'
import { onPreviewRendered } from './preview'
import type { DocumentToolsContext } from './documentTools'
import type { createModelSession } from './modelClient'
import { automaticTranslation, openTranslationSettings } from './translationSettings'
import { openPluginCenter } from './pluginCenter'
import { runCommand } from './commands'
import { isRestoredSelection } from './chatWorkspace'

const TRANSLATE = 'bundled.translation', CHAT = 'bundled.ai-chat'
const enabled = (id: string) => pluginSnapshot().some(p => p.id === id && p.state === 'active')
type SelectionAction = 'translate' | 'explain' | 'summarize'
export function selectionActionEnabled(action: SelectionAction): boolean {
  return enabled(action === 'translate' ? TRANSLATE : CHAT)
}
export function openSelectionAction(action: SelectionAction) {
  const plugin = action === 'translate' ? TRANSLATE : CHAT
  if (!enabled(plugin) || !runCommand(`${plugin}.${action}`)) openPluginCenter(plugin)
}
export function registerModelPlugin(ctx: DocumentToolsContext, clearEditorSelection: () => void) {
  const sessions = new Map<string, () => ReturnType<typeof createModelSession>>()
  const consent = new SelectionConsent()
  // Keep at most one thread per recent document in this window and library.
  // A regular file-tree click can replace a tab, so key by path, not tab index.
  const threads = new Map<string, ChatThread>()
  let library = ctx.root()
  let replacing = false
  let last: ModelSelection | undefined, toolbar: HTMLElement | undefined
  let lastAuto: ModelSelection | undefined, dragging = false
  let popup: { close(): void; path: string } | undefined
  let chat: ReturnType<typeof modelChatPanel> | undefined
  let hintTimer: ReturnType<typeof setTimeout> | undefined
  const clearToolbar = () => {
    toolbar?.remove()
    toolbar = undefined
    clearTimeout(hintTimer)
  }
  const chosen = () => last?.path === ctx.path() && last.expected === ctx.content() ? last : liveModelSelection(ctx)
  const hint = () => {
    clearToolbar()
    const node = element('div', '请先在阅读视图或编辑器中选中文字。', 'selection-actions')
    node.setAttribute('role', 'status')
    const close = button('×', clearToolbar, node)
    close.setAttribute('aria-label', '关闭提示')
    toolbar = node
    document.body.append(node)
    placeSelectionSurface(node, { left: (window.innerWidth - node.offsetWidth) / 2, top: 100, bottom: 100 })
    const scheduleDismissal = () => {
      clearTimeout(hintTimer)
      hintTimer = setTimeout(() => {
        if (document.activeElement !== close && !node.matches(':hover')) clearToolbar()
      }, 3500)
    }
    close.onblur = scheduleDismissal
    node.onpointerleave = scheduleDismissal
    scheduleDismissal()
  }
  const openChat = (thread: ChatThread, quick?: QuickQuestion) => {
    const { path } = thread.source
    if (!enabled(CHAT) || ctx.path() !== path) return
    clearToolbar(); popup?.close(); chat?.close()
    threads.delete(path)
    threads.set(path, thread)
    chat = modelChatPanel(ctx, thread, ended => {
      // Opening and closing a blank composer must not evict a saved draft.
      if (ended || (thread.source.action === 'none' && !thread.turns.length && !thread.draft)) threads.delete(path)
      if (threads.size > 12) threads.delete(threads.keys().next().value!)
      chat = undefined
    }, sessions.get(CHAT)!(), consent, quick)
  }
  const showChat = async (source: ModelSelection | undefined, quick?: QuickQuestion) => {
    if (!enabled(CHAT) || replacing) return
    if (!source) { hint(); return }
    const previous = threads.get(source.path)
    if (previous && !quick && previous.matches(source)) {
      if (chat) chat.focus()
      else openChat(previous)
      return
    }
    if (previous && (previous.turns.length || previous.draft)) {
      const revision = consent.revision, active = chat
      replacing = true
      try {
        const accepted = await window.mdr.confirm({
          title: '改用这段选文？', okLabel: '改用选文',
          message: '将清空本篇文档原有的引用、对话和草稿。其他文档不受影响。',
        })
        if (revision !== consent.revision || chat !== active || ctx.path() !== source.path ||
            ctx.content() !== source.expected || threads.get(source.path) !== previous) return
        if (!accepted) return
      } catch { return }
      finally { replacing = false }
    }
    openChat(new ChatThread({ ...source, action: 'selection' }), quick)
  }
  const showTranslation = (source: ModelSelection | undefined) => {
    if (!enabled(TRANSLATE)) return
    if (!source) { hint(); return }
    clearToolbar(); popup?.close()
    popup = translationPopover(ctx, source, () => { popup = undefined }, enabled(CHAT) ? () => void showChat(source, 'explain') : undefined, sessions.get(TRANSLATE)!())
  }
  const showTools = (source: ModelSelection) => {
    clearToolbar()
    if (!enabled(TRANSLATE) && !enabled(CHAT)) return
    last = source
    const node = element('div', '', 'selection-actions'); node.setAttribute('role', 'toolbar'); node.setAttribute('aria-label', '选文操作')
    node.onpointerdown = e => { e.preventDefault() }
    if (enabled(TRANSLATE)) button('翻译', () => showTranslation(source), node)
    if (enabled(CHAT)) { button('解释', () => void showChat(source, 'explain'), node); button('总结', () => void showChat(source, 'summarize'), node) }
    button('收起', clearToolbar, node); document.body.append(node); toolbar = node; placeSelectionSurface(node, source.rect)
  }
  let selectionTimer: ReturnType<typeof setTimeout>
  const launcher = document.getElementById('btn-ai-reader')!
  launcher.setAttribute('aria-expanded', 'false')
  // Keep a live preview selection through the pointer's default focus change.
  launcher.addEventListener('pointerdown', event => {
    if (event.button === 0 && enabled(CHAT)) event.preventDefault()
  })
  launcher.addEventListener('click', () => {
    if (!enabled(CHAT)) { openPluginCenter(CHAT); return }
    const path = ctx.path()
    if (!path) return
    clearTimeout(selectionTimer)
    // The launcher can attach a live excerpt, never a send intent.
    // CodeMirror retains ranges after focus moves into the reading pane.
    // A background editor range must never replace a cleared preview selection.
    const editorFocused = !!document.activeElement?.closest('#editor-host')
    const source = liveModelSelection(ctx, false, editorFocused)
    last = undefined; lastAuto = undefined
    clearToolbar(); popup?.close()
    const thread = threads.get(path)
    if (source) void showChat(source)
    else if (chat) chat.focus()
    else if (thread) openChat(thread)
    else openChat(new ChatThread({ action: 'none', text: '', path }))
  })
  window.mdr.onModelDestinationChanged?.(onlyModel => {
    consent.clear()
    if (onlyModel) return
    clearTimeout(selectionTimer); dragging = false
    last = undefined; lastAuto = undefined
    clearToolbar(); popup?.close()
    // A first connection has no previous service or transcript to discard.
    // Keep the local quote and draft, never a previously configured chat.
    const setup = chat?.awaitingSetup()
    for (const [path, thread] of threads) {
      if (thread.connection === 'offline') thread.connection = 'connecting'
      else threads.delete(path)
    }
    if (setup) return
    chat?.close()
    const selection = window.getSelection()
    if (selection?.anchorNode && document.getElementById('preview')?.contains(selection.anchorNode)) selection.removeAllRanges()
    clearEditorSelection()
  })
  const readSelection = (editorOnly = false) => {
    if (document.querySelector('dialog[open], #reading-settings:popover-open')) return
    const source = liveModelSelection(ctx, editorOnly, editorOnly)
    if (source) {
      if (enabled(TRANSLATE) && automaticTranslation() && !chat && !dragging) {
        const same = lastAuto?.path === source.path && lastAuto.expected === source.expected && lastAuto.text === source.text && lastAuto.from === source.from
        if (!same) { lastAuto = source; last = source; showTranslation(source) }
      } else showTools(source)
    } else { last = undefined; lastAuto = undefined; clearToolbar() }
  }
  document.addEventListener('selectionchange', () => {
    const native = window.getSelection(), preview = document.getElementById('preview')
    if (native && isRestoredSelection(native)) { clearTimeout(selectionTimer); return }
    if (native?.anchorNode && preview?.contains(native.anchorNode) && !dragging) { clearTimeout(selectionTimer); selectionTimer = setTimeout(() => readSelection(), 180) }
    else if (native?.isCollapsed) clearToolbar()
  })
  for (const event of ['pointerup', 'keyup']) document.getElementById('editor-pane')!.addEventListener(event, () => { clearTimeout(selectionTimer); selectionTimer = setTimeout(() => readSelection(true), 80) })
  document.addEventListener('pointerdown', e => {
    const target = e.target as Element
    if (target.closest('#preview, #editor-pane')) { dragging = true; lastAuto = undefined; clearTimeout(selectionTimer) }
    if (!target.closest('.selection-actions, .translation-popover, .ai-chat-panel, dialog')) { clearToolbar(); popup?.close() }
  })
  document.addEventListener('pointerup', event => {
    if (!dragging) return
    dragging = false; clearTimeout(selectionTimer)
    selectionTimer = setTimeout(() => readSelection(!!(event.target as Element).closest('#editor-pane')), 180)
  })
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented ||
      document.querySelector('dialog[open], :popover-open, #pc-overlay.visible')) return
    if (popup) popup.close()
    else if (toolbar) clearToolbar()
    else if (chat) { e.preventDefault(); chat.close(true) }
  })
  const invalidate = () => {
    if (last && (last.path !== ctx.path() || last.expected !== ctx.content())) { last = undefined; clearToolbar() }
    if (popup && popup.path !== ctx.path()) popup.close()
    if (chat && chat.path !== ctx.path()) chat.close()
    else chat?.refreshDocument()
    if (library !== ctx.root()) {
      library = ctx.root()
      chat?.close()
      threads.clear()
    }
  }
  onPreviewRendered(invalidate)
  window.addEventListener('inkleaf-document-changed', () => {
    clearToolbar()
    invalidate()
  })
  window.addEventListener('resize', () => { clearToolbar(); popup?.close() })
  document.getElementById('preview-scroll')!.addEventListener('scroll', () => { clearToolbar(); popup?.close() }, { passive: true })
  onPluginStateChange(() => {
    clearToolbar()
    if (!enabled(TRANSLATE)) popup?.close()
    if (!enabled(CHAT)) { consent.clear(); chat?.close(); threads.clear() }
    const label = enabled(CHAT) ? 'AI 问询，打开或继续对话' : '在插件中心启用 AI 问询'
    launcher.setAttribute('aria-label', label)
    launcher.dataset.tooltip = label
  })
  inheritPluginOptOut('bundled.ai-reader', [TRANSLATE, CHAT])
  for (const translation of [true, false]) {
    const id = translation ? TRANSLATE : CHAT
    registerBundledPlugin(id, { id, name: translation ? '划词翻译' : 'AI 问询', version: translation ? '1.1.0' : '1.2.0', author: 'Inkleaf', category: '阅读',
      description: translation ? '选中文字，就近打开翻译浮窗；支持多语言、复制和安全替换。' : '直接提问，或引用选文、章节和全文。支持 Markdown、公式和按需加载图片。',
      usage: translation ? '在阅读视图或编辑器选中文字，点击「翻译」。使用应用级「模型连接」，可在划词翻译设置中开启选中即译。' : '点击「问询」打开或继续对话，不会自动发送。选中后可点击「解释」或「总结」。首次发送选文或更换服务、模型后会请你确认。不引用时可直接提问。引用章节或全文时，每次发送前都会确认。',
      permissions: ['commands', 'model'], contributes: { commands: translation ? [{ id: `${id}.translate`, title: '翻译选中文字' }, { id: `${id}.settings`, title: '划词翻译设置…' }] : [{ id: `${id}.explain`, title: '解释选中文字' }, { id: `${id}.summarize`, title: '总结选中文字' }] },
      changelog: [
        ...(translation ? [] : [{ version: '1.2.0', notes: '可主动引用全文，预览原文并确认发送后提问。' }]),
        { version: '1.1.0', notes: translation ? '翻译浮窗跟随内容调整位置，切换目标语言后清除旧译文。' : '分开回答操作和提问输入区，生成时可直接停止。' },
        { version: '1.0.0', notes: '从选文助手拆分，共用应用级模型连接。' },
      ],
    }, ink => {
      sessions.set(id, () => ink.model.createSession())
      if (translation) {
        ink.commands.register({ id: `${id}.translate`, title: '翻译选中文字', run: () => showTranslation(chosen()) })
        ink.commands.register({ id: `${id}.settings`, title: '划词翻译设置…', run: openTranslationSettings })
      }
      else for (const action of ['explain', 'summarize'] as const) ink.commands.register({ id: `${id}.${action}`, title: `${action === 'explain' ? '解释' : '总结'}选中文字`, run: () => void showChat(chosen(), action) })
    })
  }
  return () => chat?.close()
}
