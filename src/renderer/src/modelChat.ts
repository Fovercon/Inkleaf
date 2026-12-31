import { element } from './toolDialog'
import { openServiceSettings } from './serviceSettings'
import type { createModelSession } from './modelClient'
import { chatPane, openChatWorkspace, type SourcePane } from './chatWorkspace'
import { applyModelResult, canInsertAfterParagraph } from './modelSelection'
import { renderModelMarkdown } from './modelMarkdown'
import { formatShortcut } from './platform'
import { surfaceButton as button, modelConnectionLabel, copyModelText } from './modelSurface'
import type { DocumentToolsContext } from './documentTools'
import { sameModelDestination, type ConfirmedModel } from '../../shared/services'
import type { ChatSource, ChatThread, QuickQuestion, Turn } from './chatThread'
import '../styles/modelChat.css'

const referenceLimit = 20000
function documentReference(ctx: DocumentToolsContext, status: HTMLElement) {
  const text = ctx.content()
  if (text.length > referenceLimit) status.textContent = '全文超过 20000 个字符，请选中一段文字提问。'
  else if (!text.trim()) status.textContent = '当前文档为空，请先写入内容。'
  else return text
}

function chatSurface(path: string, onClose: (discard: boolean) => void, pane?: SourcePane, thread?: ChatThread) {
  let restoreWorkspace: (restore: boolean) => void
  const launcher = document.getElementById('btn-ai-reader')!
  const node = element('aside', '', 'ai-chat-panel'); node.id = 'ai-chat-panel'; node.setAttribute('aria-label', 'AI 问询侧栏')
  node.tabIndex = -1
  const header = element('header', '', 'model-surface-header')
  header.append(element('strong', 'AI 问询'))
  const info = element('p', '', 'model-connection')
  let off: () => void, localDraft = false, seenDestination = false
  const close = (restoreFocus = false, discard = false) => {
    if (!node.isConnected) return
    off()
    onClose(discard)
    node.remove()
    launcher.setAttribute('aria-expanded', 'false')
    launcher.removeAttribute('aria-controls')
    restoreWorkspace(restoreFocus && !discard)
    if (restoreFocus) launcher.focus({ preventScroll: true })
  }
  const show = (onConnection: (configured: boolean) => void, ...content: HTMLElement[]) => {
    const settings = button('模型连接', () => openServiceSettings('model'), header)
    settings.hidden = true
    off = modelConnectionLabel(info, (state, target) => {
      const configured = state === 'configured'
      seenDestination ||= configured
      localDraft = !seenDestination && state === 'missing'
      if (thread) {
        if (target && typeof thread.connection === 'object' && !sameModelDestination(target, thread.connection)) {
          close(false, true)
          return
        }
        if (target) thread.connection = target
        else if (localDraft && thread.connection === 'unknown') thread.connection = 'offline'
      }
      settings.hidden = !configured
      onConnection(configured)
    })
    const fold = button('收起', () => close(true), header)
    fold.setAttribute('aria-keyshortcuts', 'Escape')
    fold.title = '收起问询，保留本窗口中的对话和草稿（Esc）'
    node.append(header, info, ...content)
    document.body.append(node)
    launcher.setAttribute('aria-expanded', 'true')
    launcher.setAttribute('aria-controls', node.id)
    restoreWorkspace = openChatWorkspace(path, pane)
  }
  const focus = () => (node.querySelector<HTMLTextAreaElement>('textarea:enabled') ?? node).focus({ preventScroll: true })
  return { node, header, show, handle: { path, close, focus, awaitingSetup: () => thread ? thread.connection === 'offline' : localDraft } }
}

/** Opening the guide neither reads the document nor starts a model session. */
export function modelChatGuide(ctx: DocumentToolsContext, path: string, onDocument: (source: ChatSource) => void, onClose: () => void) {
  const { node, show, handle } = chatSurface(path, onClose)
  const guide = element('div', '', 'model-chat-guide')
  guide.id = 'model-chat-guide'
  guide.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-chat"/></svg>'
  const intro = element('p')
  guide.append(element('h2', '围绕文档提问'), intro)
  const actions = element('div', '', 'model-surface-actions')
  const status = element('p', '', 'model-status'); status.setAttribute('role', 'status')
  const cite = () => {
    if (!node.isConnected || ctx.path() !== path) return
    const text = documentReference(ctx, status)
    if (text) onDocument({ action: 'document', path, text, pane: chatPane })
  }
  const primary = button('连接模型', () => openServiceSettings('model'), actions)
  primary.className = 'model-primary'
  primary.disabled = true
  const preview = button('先看发送范围', cite, actions)
  preview.hidden = true
  guide.append(actions, status)
  node.setAttribute('aria-describedby', guide.id)
  show(configured => {
    intro.textContent = configured ? '选中文字后点击「解释」或「总结」，也可以引用全文，输入自己的问题。'
      : '连接模型后即可提问。你也可以先在本机预览引用的全文，写下问题。'
    primary.disabled = false
    primary.textContent = configured ? '引用全文' : '连接模型'
    primary.onclick = configured ? cite : () => openServiceSettings('model')
    preview.hidden = configured
  }, guide, element('small', '全文可先预览，每次发送前都会请你确认。', 'model-disclosure'))
  handle.focus()
  return handle
}

/** One grant per window. A change invalidates even a prompt still awaiting a reply. */
export class SelectionConsent {
  target?: ConfirmedModel
  revision = 0
  clear() { this.target = undefined; this.revision++ }
  allows(target: ConfirmedModel) {
    return this.target?.model === target.model && sameModelDestination(this.target, target)
  }
}

function appendTurn(messages: HTMLElement, turn: Turn) {
  const user = element('article', '', 'model-message user')
  user.append(element('small', '你'), element('p', turn.prompt))
  const answer = element('article', '', 'model-message assistant')
  const body = element('div', '正在生成…', 'model-answer md-preview')
  answer.append(element('small', '墨页 AI'), body)
  messages.append(user, answer)
  const markIncomplete = () => {
    answer.classList.add('incomplete')
    if (turn.output.trim()) answer.append(element('small', turn.error?.includes('截断') ? '回答已截断' : '回答未完成'))
    else body.textContent = turn.error?.includes('长度上限') ? turn.error : '本次未收到回答。可以重试，问题已保留。'
  }
  if (turn.output) renderModelMarkdown(body, turn.output)
  if (turn.error) markIncomplete()
  return { body, markIncomplete }
}

export function modelChatPanel(ctx: DocumentToolsContext, thread: ChatThread, onClose: (ended: boolean) => void,
  task: ReturnType<typeof createModelSession>, consent: SelectionConsent, quick?: QuickQuestion) {
  const { source, turns, position } = thread
  const selection = source.action === 'document' ? undefined : source
  const filename = source.path.split(/[\\/]/).pop()
  let disposed = false, pending = false, confirming = false, applying = false
  let renderTimer: ReturnType<typeof setTimeout> | undefined
  const { header, show, handle } = chatSurface(source.path, ended => {
    disposed = true
    task.dispose()
    clearTimeout(renderTimer)
    if (!ended) {
      if (pending) turns[turns.length - 1].error = '已停止生成，问题已保留。'
      else thread.draft = question.value
      thread.status = pending ? '已停止生成，问题已保留。' : confirming ? '' : status.textContent ?? ''
      thread.position = {
        messages: messages.scrollTop, expanded: quote.open, reference: quote.querySelector('blockquote')!.scrollTop,
        start: question.selectionStart, end: question.selectionEnd, input: question.scrollTop,
      }
    }
    onClose(ended)
  }, source.pane, thread)
  const quote = element('details', '', 'model-source')
  const showReference = () => {
    quote.replaceChildren(element('summary', `引用${selection ? '选文' : '全文'} · ${source.text.length} 字符 · ${filename}`), element('blockquote', source.text))
    quote.open = !selection
  }
  showReference()
  if (position) quote.open = position.expanded
  const reset = async (end: boolean) => {
    if (pending || applying || confirming || disposed || ctx.path() !== source.path) return
    const next = !end && source.action === 'document' ? documentReference(ctx, status) : undefined
    if (!end && source.action === 'document' && !next) return
    confirming = true; update()
    try {
      if (end || turns.length) {
        const accepted = await window.mdr.confirm(end ? {
          title: '结束本篇对话？', okLabel: '结束对话',
          message: `将清除本窗口中《${filename}》的引用、对话和未发送的草稿。其他文档不受影响。`,
        } : {
          title: '开始新对话？', okLabel: '新对话',
          message: `将清空《${filename}》的问答，保留草稿，${selection ? '继续引用原选文' : '重新引用当前全文'}。`,
        })
        if (!accepted || disposed || ctx.path() !== source.path) return
      }
      if (end) { handle.close(true, true); return }
      if (next) {
        if (ctx.content() !== next) { status.textContent = '文档已修改，请重新引用。'; return }
        source.text = next
        showReference()
      }
      turns.length = 0
      messages.replaceChildren()
      status.textContent = selection ? '已清空对话，引用选文保持不变。' : '已清空对话，重新引用了当前全文。'
    } catch {
      status.textContent = '无法确认操作，对话已保留。'
    } finally {
      confirming = false
      if (!disposed) { update(); question.focus() }
    }
  }
  const fresh = button('新对话', () => void reset(false), header)
  fresh.title = '清空问答，保留问题草稿'
  const messages = element('div', '', 'model-messages'); messages.setAttribute('role', 'log'); messages.setAttribute('aria-label', '问询对话')
  for (const turn of turns) appendTurn(messages, turn)
  const composer = element('div', '', 'model-composer'), question = element('textarea')
  question.setAttribute('aria-label', '向 AI 提问'); question.placeholder = selection ? '基于选文提问，或继续追问…' : '针对全文提问，或继续追问…'; question.maxLength = 4000; question.rows = 2
  question.autocomplete = 'off'
  question.value = quick ? (quick === 'summarize' ? '请总结这段选文的主要内容。' : '请解释这段选文中的概念、逻辑与背景。') : thread.draft
  const actions = element('div', '', 'model-surface-actions'), status = element('p', '', 'model-status'); status.setAttribute('role', 'status')
  const tools = element('div', '', 'model-surface-actions model-output-actions')
  const copy = button('复制回答', () => copyModelText(turns.at(-1)?.output ?? '', status), tools)
  const insert = button('插入本段后', () => void apply(), tools)
  insert.title = '在选文所在段落之后另起一段插入回答'
  const copyOnly = element('small', '无法确定段落位置，可复制回答。')
  tools.append(copyOnly)
  let insertable: boolean | undefined
  const end = button('结束对话', () => void reset(true), actions)
  end.className = 'model-end-chat'
  const hint = element('small', formatShortcut('CmdOrCtrl+Enter') + ' 发送')
  actions.append(hint)
  let configured: boolean | undefined
  const send = button('连接模型', () => configured ? void ask() : openServiceSettings('model'), actions)
  const stop = button('停止', () => { task.cancel(); status.textContent = '正在取消…' }, actions)
  send.className = 'model-primary'
  const disclosure = element('small', selection ? '只发送选文和本次对话，图片需点击加载。' : '每次确认后都会发送全文和本次对话，包括文档属性与注释。', 'model-disclosure')
  composer.append(question, actions, status)
  const update = () => {
    send.hidden = end.hidden = pending; stop.hidden = !pending; hint.hidden = pending || !configured
    const last = turns.at(-1)
    tools.hidden = pending || !last?.output.trim()
    const offerInsert = !!selection && !!last && !pending && !last.error && !last.inserted
    if (offerInsert) insertable ??= canInsertAfterParagraph(selection)
    insert.hidden = !offerInsert || !insertable
    copyOnly.hidden = !offerInsert || !!insertable
    messages.setAttribute('aria-busy', String(pending))
    const busy = pending || applying || confirming
    send.disabled = busy || configured === undefined || (configured && (!question.value.trim() || source.text.length > referenceLimit))
    stop.disabled = !pending; copy.disabled = tools.hidden; insert.disabled = busy || insert.hidden
    fresh.disabled = end.disabled = question.disabled = busy
  }
  const apply = async () => {
    const last = turns.at(-1)
    if (!selection || !last || insert.disabled || disposed) return
    applying = true; update()
    try {
      await applyModelResult(ctx, selection, last.output, false)
      last.inserted = true
      status.textContent = '已写入文档，历史中保留原文。'
    } catch (e) { status.textContent = e instanceof Error ? e.message : '文档已变化，回答已保留' }
    finally { applying = false; if (!disposed) update() }
  }
  const ask = async () => {
    if (!configured || disposed || confirming || pending || applying || !question.value.trim() || source.text.length > referenceLimit) return
    if (ctx.path() !== source.path) { handle.close(); return }
    const draft = question.value, prompt = draft.trim()
    const { history: before, trimmed } = thread.context()
    const revision = consent.revision
    const stale = () => {
      if (disposed || ctx.path() !== source.path) return true
      if (consent.revision !== revision) status.textContent = '模型已更换，未发送。请重新确认发送。'
      else if (ctx.content() !== (selection?.expected ?? source.text)) {
        status.textContent = selection ? '文档已修改，请重新选择文字。' : '文档已修改，请点击「新对话」重新引用全文。'
      } else return false
      return true
    }
    if (stale()) return
    let confirmed: ConfirmedModel
    confirming = true; status.textContent = '正在确认发送范围…'; update()
    try {
      const { provider, endpoint, model } = await window.mdr.serviceSettings()
      if (stale()) return
      if (!endpoint || !model) { status.textContent = '请先在「模型连接」中配置服务。'; return }
      confirmed = { provider, endpoint, model }
      if (typeof thread.connection !== 'object' || !sameModelDestination(confirmed, thread.connection)) {
        status.textContent = '模型服务已更换，未发送。请重新引用。'
        return
      }
      if (!selection || !consent.allows(confirmed)) {
        const target = `${new URL(endpoint).host}（${model}）`
        const approved = await window.mdr.confirm(selection ? {
          title: '发送选文？', okLabel: '发送选文',
          message: `将选文（${source.text.length} 个字符）${before.length ? '、问题和本次对话' : '和问题'}发送至 ${target}？\n在此窗口使用该模型时，后续选文问询将直接发送。`,
        } : {
          title: '发送全文？', okLabel: '发送全文',
          message: `将《${filename}》的 Markdown 全文（${source.text.length} 个字符，含文档属性和注释）、问题和本次对话发送至 ${target}？`,
        })
        if (stale()) return
        if (!approved) { status.textContent = '已取消发送，问题已保留。'; return }
        if (selection) consent.target = confirmed
        else quote.open = false
      }
    } catch {
      status.textContent = '无法确认模型连接，未发送。请重试。'
      return
    } finally {
      confirming = false
      if (!disposed) { update(); question.focus() }
    }
    const turn: Turn = { prompt, output: '' }
    turns.push(turn)
    thread.draft = draft
    pending = true; question.value = ''; update()
    const { body, markIncomplete } = appendTurn(messages, turn)
    messages.scrollTop = messages.scrollHeight
    const contextHint = trimmed ? '较早的对话已从本次上下文中移除。' : ''
    status.textContent = contextHint + '正在生成…'
    const paint = () => {
      renderTimer = undefined
      if (!disposed) { const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 90; renderModelMarkdown(body, turn.output); if (nearBottom) messages.scrollTop = messages.scrollHeight }
    }
    try {
      turn.output = await task.run({ action: 'chat', text: source.text, question: prompt, history: before }, text => {
        if (!turn.output.trim() && text.trim()) status.textContent = contextHint + '正在生成…'
        turn.output = text
        if (!renderTimer) renderTimer = setTimeout(paint, 100)
      }, confirmed, () => {
        status.textContent = contextHint + '思考中…'
        body.textContent = '正在等待正文…'
      })
      if (disposed) return
      clearTimeout(renderTimer); paint(); thread.draft = ''
      status.textContent = turn.output.length <= 20000 ? '已完成，可以继续追问。回答仅保留在本次窗口中。' : '已完成。回答较长，下次提问将只使用引用内容，不携带此前对话。'
    } catch (e) {
      if (disposed) return
      clearTimeout(renderTimer); paint()
      question.value = draft
      const message = e instanceof Error ? e.message : '请求失败，请重试。'
      status.textContent = message
      turn.error = message
      markIncomplete()
    } finally { pending = false; if (!disposed) update() }
  }
  const initialRevision = consent.revision
  const initialPrompt = question.value
  show(ready => {
    const first = configured === undefined
    configured = ready
    send.textContent = ready ? '发送' : '连接模型'
    if (ready) send.setAttribute('aria-keyshortcuts', window.mdr.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter')
    else send.removeAttribute('aria-keyshortcuts')
    update()
    // Only the original selection action can initiate a request. Finishing
    // setup or changing a model must never submit a draft.
    if (first && ready && quick && selection && consent.revision === initialRevision && question.value === initialPrompt) void ask()
  }, quote, messages, tools, composer, disclosure)
  question.oninput = () => { thread.draft = question.value; update() }
  question.onkeydown = event => { if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); void ask() } }
  status.textContent = thread.status
  if (source.text.length > referenceLimit) status.textContent = '选文超过 20000 字符，请缩小选择范围。'
  update(); question.focus({ preventScroll: true })
  if (position) {
    question.setSelectionRange(position.start, position.end)
    question.scrollTop = position.input
    quote.querySelector('blockquote')!.scrollTop = position.reference
    messages.scrollTop = position.messages
  }
  return handle
}
