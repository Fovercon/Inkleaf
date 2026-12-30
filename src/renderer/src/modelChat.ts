import { element } from './toolDialog'
import { openServiceSettings } from './serviceSettings'
import { createModelSession } from './modelClient'
import { chatPane, openChatWorkspace, type SourcePane } from './chatWorkspace'
import { applyModelResult, type ModelSelection } from './modelSelection'
import { renderModelMarkdown } from './modelMarkdown'
import { formatShortcut } from './platform'
import { surfaceButton as button, modelConnectionLabel, copyModelText } from './modelSurface'
import type { DocumentToolsContext } from './documentTools'
import { sameModelDestination, type ConfirmedModel, type ModelMessage } from '../../shared/services'
import '../styles/modelChat.css'

const referenceLimit = 20000
export type ChatSource = (ModelSelection & { action: 'explain' | 'summarize' }) | { action: 'document'; path: string; text: string; pane?: SourcePane }

function documentReference(ctx: DocumentToolsContext, status: HTMLElement) {
  const text = ctx.content()
  if (text.length > referenceLimit) status.textContent = '全文超过 20000 个字符，请选中一段文字提问。'
  else if (!text.trim()) status.textContent = '当前文档为空，请先写入内容。'
  else return text
}

function chatSurface(path: string, onClose: () => void, pane?: SourcePane) {
  let restoreWorkspace: (restore: boolean) => void
  const launcher = document.getElementById('btn-ai-reader')!
  const node = element('aside', '', 'ai-chat-panel'); node.id = 'ai-chat-panel'; node.setAttribute('aria-label', 'AI 问询侧栏')
  node.tabIndex = -1
  const header = element('header', '', 'model-surface-header')
  header.append(element('strong', 'AI 问询'))
  const info = element('p', '', 'model-connection')
  let off: () => void, localDraft = false, seenDestination = false
  const close = (restoreFocus = false) => {
    if (!node.isConnected) return
    off()
    node.remove()
    launcher.setAttribute('aria-expanded', 'false')
    launcher.removeAttribute('aria-controls')
    onClose()
    restoreWorkspace(restoreFocus)
    if (restoreFocus) launcher.focus({ preventScroll: true })
  }
  const show = (onConnection: (configured: boolean) => void, ...content: HTMLElement[]) => {
    const settings = button('模型连接', () => openServiceSettings('model'), header)
    settings.hidden = true
    off = modelConnectionLabel(info, state => {
      const configured = state === 'configured'
      seenDestination ||= configured
      localDraft = !seenDestination && state === 'missing'
      settings.hidden = !configured
      onConnection(configured)
    })
    button('关闭', () => close(true), header)
    node.append(header, info, ...content)
    document.body.append(node)
    launcher.setAttribute('aria-expanded', 'true')
    launcher.setAttribute('aria-controls', node.id)
    restoreWorkspace = openChatWorkspace(path, pane)
  }
  const focus = () => (node.querySelector<HTMLTextAreaElement>('textarea:enabled') ?? node).focus({ preventScroll: true })
  return { node, header, show, handle: { path, close, focus, awaitingSetup: () => localDraft } }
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

export function modelChatPanel(ctx: DocumentToolsContext, source: ChatSource, onClose: () => void, task = createModelSession(), consent = new SelectionConsent()) {
  const selection = source.action === 'document' ? undefined : source
  const filename = source.path.split('/').pop()
  let disposed = false, pending = false, confirming = false, history: ModelMessage[] = [], lastOutput = '', lastSuccess = false, applying = false
  let renderTimer: ReturnType<typeof setTimeout> | undefined
  const { header, show, handle } = chatSurface(source.path, () => {
    disposed = true
    task.dispose()
    clearTimeout(renderTimer)
    onClose()
  }, source.pane)
  const quote = element('details', '', 'model-source')
  const showReference = () => {
    quote.replaceChildren(element('summary', `引用${selection ? '选文' : '全文'} · ${source.text.length} 字符 · ${filename}`), element('blockquote', source.text))
    quote.open = !selection
  }
  showReference()
  const fresh = button('新对话', () => {
    if (pending || applying || confirming || disposed || ctx.path() !== source.path) return
    if (source.action === 'document') {
      const text = documentReference(ctx, status)
      if (!text) return
      source.text = text
      showReference()
    }
    history = []; lastOutput = ''; lastSuccess = false; messages.replaceChildren()
    status.textContent = selection ? '已清空对话，引用选文保持不变。' : '已清空对话，重新引用了当前全文。'
    update(); question.focus()
  }, header)
  const messages = element('div', '', 'model-messages'); messages.setAttribute('role', 'log'); messages.setAttribute('aria-label', '问询对话')
  const composer = element('div', '', 'model-composer'), question = element('textarea')
  question.setAttribute('aria-label', '向 AI 提问'); question.placeholder = selection ? '基于选文提问，或继续追问…' : '针对全文提问，或继续追问…'; question.maxLength = 4000; question.rows = 2
  if (selection) question.value = selection.action === 'summarize' ? '请总结这段选文的主要内容。' : '请解释这段选文中的概念、逻辑与背景。'
  const actions = element('div', '', 'model-surface-actions'), status = element('p', '', 'model-status'); status.setAttribute('role', 'status')
  const tools = element('div', '', 'model-surface-actions model-output-actions')
  const copy = button('复制回答', () => copyModelText(lastOutput, status), tools)
  const insert = button('插入选文后', () => void apply(), tools)
  const hint = element('small', formatShortcut('CmdOrCtrl+Enter') + ' 发送')
  actions.append(hint)
  let configured: boolean | undefined
  const send = button('连接模型', () => configured ? void ask() : openServiceSettings('model'), actions)
  const stop = button('停止', () => { task.cancel(); status.textContent = '正在取消…' }, actions)
  send.className = 'model-primary'
  const disclosure = element('small', selection ? '只发送选文和本次对话，图片需点击加载。' : '每次确认后都会发送全文和本次对话，包括文档属性与注释。', 'model-disclosure')
  composer.append(question, actions, status)
  const update = () => {
    send.hidden = pending; stop.hidden = !pending; hint.hidden = pending || !configured
    tools.hidden = pending || !lastOutput
    insert.hidden = !selection?.applicable || !lastSuccess && !applying
    messages.setAttribute('aria-busy', String(pending))
    const busy = pending || applying || confirming
    send.disabled = busy || configured === undefined || (configured && (!question.value.trim() || source.text.length > referenceLimit))
    stop.disabled = !pending; copy.disabled = !lastOutput; insert.disabled = busy || !lastSuccess || !selection?.applicable; fresh.disabled = busy
    question.disabled = busy
  }
  const apply = async () => {
    if (!selection || pending || applying || !lastSuccess) return
    applying = true; update()
    try { await applyModelResult(ctx, selection, lastOutput, false); lastSuccess = false; status.textContent = '已写入文档，历史中保留原文。' }
    catch (e) { status.textContent = e instanceof Error ? e.message : '文档已变化，回答已保留' }
    finally { applying = false; if (!disposed) update() }
  }
  const ask = async () => {
    if (!configured || disposed || confirming || pending || applying || !question.value.trim() || source.text.length > referenceLimit) return
    if (ctx.path() !== source.path) { handle.close(); return }
    const draft = question.value, prompt = draft.trim(), before = history.slice()
    const revision = consent.revision
    const stale = () => {
      if (disposed || ctx.path() !== source.path) return true
      if (selection) {
        if (consent.revision === revision) return false
        status.textContent = '模型已更换，未发送。请重新确认发送。'
      } else {
        if (ctx.content() === source.text) return false
        status.textContent = '文档已修改，请点击「新对话」重新引用全文。'
      }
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
    let trimmed = false
    while (before.length > 18 || before.reduce((n, m) => n + m.content.length, 0) > 40000) { before.splice(0, 2); trimmed = true }
    pending = true; lastSuccess = false; lastOutput = ''; question.value = ''; update()
    const user = element('article', '', 'model-message user'); user.append(element('small', '你'), element('p', prompt))
    const answer = element('article', '', 'model-message assistant'), body = element('div', '正在生成…', 'model-answer md-preview')
    answer.append(element('small', '墨页 AI'), body); messages.append(user, answer); messages.scrollTop = messages.scrollHeight
    const contextHint = trimmed ? '较早的对话已从本次上下文中移除。' : ''
    status.textContent = contextHint + '正在生成…'
    const paint = () => {
      renderTimer = undefined
      if (!disposed) { const nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 90; renderModelMarkdown(body, lastOutput); if (nearBottom) messages.scrollTop = messages.scrollHeight }
    }
    try {
      lastOutput = await task.run({ action: 'chat', text: source.text, question: prompt, history: before }, text => {
        if (!lastOutput.trim() && text.trim()) status.textContent = contextHint + '正在生成…'
        lastOutput = text
        if (!renderTimer) renderTimer = setTimeout(paint, 100)
      }, confirmed, () => {
        status.textContent = contextHint + '思考中…'
        body.textContent = '正在等待正文…'
      })
      if (disposed) return
      clearTimeout(renderTimer); paint(); lastSuccess = true
      history = lastOutput.length <= 20000 ? [...before, { role: 'user', content: prompt }, { role: 'assistant', content: lastOutput }] : []
      status.textContent = lastOutput.length <= 20000 ? '已完成，可以继续追问。回答仅保留在本次窗口中。' : '已完成。回答较长，下次提问将只使用引用内容，不携带此前对话。'
    } catch (e) {
      if (disposed) return
      clearTimeout(renderTimer); paint()
      question.value = draft
      const message = e instanceof Error ? e.message : '请求失败，请重试。'
      status.textContent = message
      answer.classList.add('incomplete')
      // This label stays with the turn even when copying or retrying changes the status.
      if (lastOutput.trim()) answer.append(element('small', message.includes('截断') ? '回答已截断' : '回答未完成'))
      else { lastOutput = ''; body.textContent = message.includes('长度上限') ? message : '本次未收到回答。可以重试，问题已保留。' }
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
    if (first && ready && selection && consent.revision === initialRevision && question.value === initialPrompt) void ask()
  }, quote, messages, tools, composer, disclosure)
  question.oninput = update
  question.onkeydown = event => { if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); void ask() } }
  if (source.text.length > referenceLimit) status.textContent = '选文超过 20000 字符，请缩小选择范围。'
  update(); question.focus()
  return handle
}
