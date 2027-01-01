import { element } from './toolDialog'
import { chatUsage } from './chatUsage'
import { openServiceSettings } from './serviceSettings'
import type { createModelSession } from './modelClient'
import { openChatWorkspace } from './chatWorkspace'
import { applyModelResult, canInsertAfterParagraph } from './modelSelection'
import { renderModelMarkdown } from './modelMarkdown'
import { formatShortcut } from './platform'
import { surfaceButton as button, modelConnectionLabel, copyModelText } from './modelSurface'
import type { DocumentToolsContext } from './documentTools'
import { REFERENCE_LIMIT, sameModelDestination, type ConfirmedModel } from '../../shared/services'
import { chatReference, referenceLabel, staleReference } from './chatReference'
import { sourceNames, type ChatSource, type ChatThread, type QuickQuestion, type Turn } from './chatThread'
import '../styles/modelChat.css'

function chatSurface(thread: ChatThread, onClose: (discard: boolean) => void) {
  const { path } = thread.source
  let workspace: ReturnType<typeof openChatWorkspace>
  const launcher = document.getElementById('btn-ai-reader')!
  const node = element('aside', '', 'ai-chat-panel'); node.id = 'ai-chat-panel'; node.setAttribute('aria-label', 'AI 问询侧栏')
  node.tabIndex = -1
  const header = element('header', '', 'model-surface-header')
  header.append(element('strong', 'AI 问询'))
  const info = element('p', '', 'model-connection')
  const meter = chatUsage(thread, info)
  let off: () => void
  const close = (restoreFocus = false, discard = false) => {
    if (!node.isConnected) return
    off()
    meter.close()
    workspace.cancelResize()
    onClose(discard)
    node.remove()
    launcher.setAttribute('aria-expanded', 'false')
    launcher.removeAttribute('aria-controls')
    workspace.close(restoreFocus && !discard)
    if (restoreFocus) launcher.focus({ preventScroll: true })
  }
  const show = (onConnection: (configured: boolean) => void, ...content: HTMLElement[]) => {
    const settings = button('模型连接', () => openServiceSettings('model'), header)
    settings.hidden = true
    off = modelConnectionLabel(info, (state, target) => {
      const configured = state === 'configured'
      if (target && typeof thread.connection === 'object' && !sameModelDestination(target, thread.connection)) {
        close(false, true)
        return
      }
      if (target) thread.connection = target
      else if (state === 'missing' && thread.connection === 'unknown') thread.connection = 'offline'
      meter.connect(target)
      settings.hidden = !configured
      onConnection(configured)
    })
    const fold = button('收起', () => close(true), header)
    fold.setAttribute('aria-keyshortcuts', 'Escape')
    fold.title = '收起问询，保留本窗口中的对话和草稿（Esc）'
    node.append(header, meter.row, meter.reminder, ...content)
    document.body.append(node)
    launcher.setAttribute('aria-expanded', 'true')
    launcher.setAttribute('aria-controls', node.id)
    workspace = openChatWorkspace(thread.source)
  }
  const focus = () => (node.querySelector<HTMLTextAreaElement>('textarea:enabled') ?? node).focus({ preventScroll: true })
  return { header, show, meter, highlight: () => workspace.highlight(thread.source), handle: { path, close, focus, awaitingSetup: () => thread.connection === 'offline' } }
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
  answer.append(element('small', '墨页 AI'), body, element('div', '', 'model-turn-usage'))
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
  const { turns, position } = thread
  let { source } = thread
  let selection = source.action === 'selection' ? source : undefined
  const filename = source.path.split(/[\\/]/).pop()
  let disposed = false, pending = false, confirming = false, applying = false
  let renderTimer: ReturnType<typeof setTimeout> | undefined
  const { header, show, handle, highlight, meter } = chatSurface(thread, ended => {
    disposed = true
    task.dispose()
    clearTimeout(renderTimer)
    if (!ended) {
      if (pending) {
        const last = turns[turns.length - 1]
        last.error = '已停止生成，问题已保留。'
        last.finished = true
      } else thread.draft = question.value
      thread.status = pending ? '已停止生成，问题已保留。' : confirming ? '' : status.textContent ?? ''
      thread.position = {
        messages: messages.scrollTop, expanded: quote.open, reference: reference.excerpt.scrollTop,
        start: question.selectionStart, end: question.selectionEnd, input: question.scrollTop,
      }
    }
    onClose(ended)
  })
  const status = element('p', '', 'model-status')
  status.setAttribute('role', 'status')
  const reference = chatReference(ctx, thread, status, next => {
    quick = undefined
    thread.revise(next)
    highlight()
    showReference()
    renderBoundary()
    status.textContent = (next.action === 'none' ? '已切到不引用。' : '已更新引用。') +
      (turns.length ? '此前问答仅供查看，不会随新问题发送。' : '')
    update()
    question.focus({ preventScroll: true })
    messages.scrollTop = messages.scrollHeight
  })
  const { quote } = reference
  const showReference = () => {
    source = thread.source
    selection = source.action === 'selection' ? source : undefined
    insertable = undefined
    reference.render()
  }
  if (position) quote.open = position.expanded
  const reset = async (end: boolean) => {
    if (pending || applying || confirming || disposed || ctx.path() !== source.path) return
    const next = !end && source.action === 'document' ? reference.read('document') : source
    if (!next) return
    confirming = true; update()
    try {
      if (end || turns.length) {
        const accepted = await window.mdr.confirm(end ? {
          title: '结束本篇对话？', okLabel: '结束对话',
          message: `将清除本窗口中《${filename}》的引用、对话和未发送的草稿。其他文档不受影响。`,
        } : {
          title: '开始新对话？', okLabel: '新对话',
          message: `将清空本窗口中《${filename}》所有版本的问答，保留草稿。${selection ? '继续引用原选文' : source.action === 'document' ? '重新引用当前全文' : source.action === 'chapter' ? '继续引用原章节' : '不引用文档'}，其他文档不受影响。`,
        })
        if (!accepted || disposed || ctx.path() !== source.path) return
      }
      if (end) { handle.close(true, true); return }
      if (next.action === 'document' && ctx.content() !== next.text) { status.textContent = '文档已修改，请重新引用。'; return }
      turns.length = 0
      thread.version = 1
      thread.source = next
      showReference()
      messages.replaceChildren()
      meter.render()
      status.textContent = source.action === 'document' ? '已清空对话，重新引用了当前全文。' : '已清空对话，保留草稿和提问范围。'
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
  const nearBottom = (distance = 2) => messages.scrollHeight - messages.scrollTop - messages.clientHeight < distance
  const boundary = (version: number, scope: ChatSource['action']) =>
    element('div', `v${version} · ${sourceNames[scope]}`, 'model-boundary')
  const renderBoundary = () => {
    if (!turns.length) return
    if (messages.lastElementChild?.classList.contains('model-boundary')) messages.lastElementChild.remove()
    if (turns.at(-1)?.version !== thread.version) messages.append(boundary(thread.version, source.action))
  }
  for (const [i, turn] of turns.entries()) {
    if (turn.version !== turns[i - 1]?.version) messages.append(boundary(turn.version, turn.scope))
    appendTurn(messages, turn)
  }
  renderBoundary()
  const guide = element('div', '', 'model-chat-guide')
  guide.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-chat"/></svg>'
  guide.append(element('h2', '想问点什么？'), element('p', '直接输入问题，或从上方选择要引用的内容。'))
  const composer = element('div', '', 'model-composer'), question = element('textarea')
  question.setAttribute('aria-label', '向 AI 提问'); question.maxLength = 4000; question.rows = 2
  question.autocomplete = 'off'
  question.value = quick ? (quick === 'summarize' ? '请总结这段选文的主要内容。' : '请解释这段选文中的概念、逻辑与背景。') : thread.draft
  const actions = element('div', '', 'model-surface-actions')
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
  const disclosure = element('small', '', 'model-disclosure')
  disclosure.id = 'model-disclosure'
  question.setAttribute('aria-describedby', disclosure.id)
  const describe = () => {
    const { history, trimmed } = thread.context()
    const count = history.length / 2
    const scope = source.action === 'none' ? '不发送文档' : `${sourceNames[source.action]} ${source.text.length} 字符`
    const previous = count ? `含本版最近 ${count} 轮问答` : '不含历史问答'
    return `${scope} · 问题 ${question.value.trim().length} 字符 · ${previous}${trimmed ? '（已裁剪）' : ''}`
  }
  composer.append(question, actions, status)
  const update = () => {
    send.hidden = end.hidden = pending; stop.hidden = !pending; hint.hidden = pending || !configured
    const last = turns.at(-1)
    tools.hidden = pending || !last?.output.trim()
    const offerInsert = !!selection && last?.version === thread.version && !pending && !last.error && !last.inserted
    if (offerInsert && selection) insertable ??= canInsertAfterParagraph(selection)
    insert.hidden = !offerInsert || !insertable
    copyOnly.hidden = !offerInsert || !!insertable
    messages.setAttribute('aria-busy', String(pending))
    const busy = pending || applying || confirming
    guide.hidden = turns.length > 0 || source.action !== 'none'
    messages.hidden = !guide.hidden
    question.placeholder = source.action === 'none' ? '直接提问，不引用文档…' : `针对${sourceNames[source.action]}提问，或继续追问…`
    if (!pending) disclosure.textContent = describe()
    reference.disable(busy)
    meter.disable(busy)
    send.disabled = busy || configured === undefined || (configured && (!question.value.trim() || source.text.length > REFERENCE_LIMIT))
    stop.disabled = !pending; copy.disabled = tools.hidden; insert.disabled = busy || insert.hidden
    fresh.disabled = end.disabled = question.disabled = busy
  }
  const apply = async () => {
    const last = turns.at(-1)
    if (!selection || !last || last.version !== thread.version || insert.disabled || disposed) return
    applying = true; update()
    try {
      await applyModelResult(ctx, selection, last.output, false)
      last.inserted = true
      status.textContent = '已写入文档，历史中保留原文。'
    } catch (e) { status.textContent = e instanceof Error ? e.message : '文档已变化，回答已保留' }
    finally { applying = false; if (!disposed) update() }
  }
  const ask = async () => {
    if (!configured || disposed || confirming || pending || applying || !question.value.trim() || source.text.length > REFERENCE_LIMIT) return
    if (ctx.path() !== source.path) { handle.close(); return }
    const draft = question.value, prompt = draft.trim()
    const { history: before, trimmed } = thread.context()
    const revision = consent.revision
    const stale = () => {
      if (disposed || ctx.path() !== source.path) return true
      if (consent.revision !== revision) status.textContent = '模型已更换，未发送。请重新确认发送。'
      else {
        const changed = staleReference(ctx, source)
        if (!changed) return false
        status.textContent = changed
        reference.updateLength()
      }
      return true
    }
    if (stale()) return
    let confirmed: ConfirmedModel, includeUsage: boolean
    confirming = true; status.textContent = '正在确认发送范围…'; update()
    try {
      const { provider, endpoint, model } = await window.mdr.serviceSettings()
      includeUsage = await meter.includeUsage(model)
      if (stale()) return
      if (!endpoint || !model) { status.textContent = '请先在「模型连接」中配置服务。'; return }
      confirmed = { provider, endpoint, model }
      if (typeof thread.connection !== 'object' || !sameModelDestination(confirmed, thread.connection)) {
        status.textContent = '模型服务已更换，未发送。请重新引用。'
        return
      }
      if (source.action !== 'none' && (!selection || !consent.allows(confirmed))) {
        const target = `${new URL(endpoint).host}（${model}）`
        const name = sourceNames[source.action]
        const label = selection ? '选文' : `《${filename}》的 Markdown ${referenceLabel(source)}`
        const previous = before.length ? `本版 ${before.length / 2} 轮问答（${before.reduce((sum, m) => sum + m.content.length, 0)} 个字符）` : '不含历史问答'
        const approved = await window.mdr.confirm({
          title: `发送${name}？`, okLabel: `发送${name}`,
          message: `发送至 ${target}\n${label} · v${thread.version}（${source.text.length} 个字符）\n问题 ${prompt.length} 个字符 · ${previous}\n` +
            (selection ? '在此窗口使用该模型时，后续选文问询将直接发送。' : '引用范围内的属性和注释也会发送。') +
            (thread.version > 1 ? '此前版本不会发送。' : ''),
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
    if (!turns.length) messages.append(boundary(thread.version, source.action))
    const turn: Turn = { model: confirmed.model, version: thread.version, scope: source.action, prompt, output: '' }
    turns.push(turn)
    thread.draft = draft
    pending = true; question.value = ''; update()
    const { body, markIncomplete } = appendTurn(messages, turn)
    messages.scrollTop = messages.scrollHeight
    const contextHint = trimmed ? '较早的对话已从本次上下文中移除。' : ''
    status.textContent = contextHint + '正在生成…'
    let followAnswer = true
    const paint = () => {
      renderTimer = undefined
      if (disposed) return
      followAnswer = nearBottom(90)
      renderModelMarkdown(body, turn.output)
      if (followAnswer) messages.scrollTop = messages.scrollHeight
    }
    try {
      turn.output = await task.run({ action: 'chat', text: source.text, question: prompt, history: before, includeUsage }, text => {
        if (!turn.output.trim() && text.trim()) status.textContent = contextHint + '正在生成…'
        turn.output = text
        if (!renderTimer) renderTimer = setTimeout(paint, 100)
      }, confirmed, () => {
        status.textContent = contextHint + '思考中…'
        body.textContent = '正在等待正文…'
      }, usage => { turn.usage = usage })
      if (disposed) return
      clearTimeout(renderTimer); paint(); thread.draft = ''
      status.textContent = turn.output.length <= 20000 ? '已完成，可以继续追问。回答仅保留在本次窗口中。' : '已完成。回答较长，下次提问不携带此前对话。'
    } catch (e) {
      if (disposed) return
      clearTimeout(renderTimer); paint()
      question.value = draft
      const message = e instanceof Error ? e.message : '请求失败，请重试。'
      status.textContent = message
      turn.error = message
      markIncomplete()
    } finally {
      pending = false
      if (!disposed) {
        turn.finished = true
        meter.render()
        update()
        // Reappearing controls reduce the log height after the last chunk.
        if (followAnswer) messages.scrollTop = messages.scrollHeight
      }
    }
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
    // The receipts and budget notice affect scrollHeight and clientHeight.
    // Restoring before the connection label renders them clamps the offset.
    if (first && position) messages.scrollTop = position.messages
    // Only the original selection action can initiate a request. Finishing
    // setup or changing a model must never submit a draft.
    if (first && ready && quick && selection && consent.revision === initialRevision && question.value === initialPrompt) void ask()
  }, reference.group, reference.note, reference.row, guide, messages, tools, composer, disclosure)
  question.oninput = () => {
    thread.draft = question.value
    if (status.textContent?.startsWith('已完成')) status.textContent = ''
    update()
  }
  question.onkeydown = event => { if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter') { event.preventDefault(); void ask() } }
  status.textContent = thread.status
  if (source.text.length > REFERENCE_LIMIT) status.textContent = '选文超过 20000 字符，请缩小选择范围。'
  update(); question.focus({ preventScroll: true })
  if (position) {
    question.setSelectionRange(position.start, position.end)
    question.scrollTop = position.input
    reference.excerpt.scrollTop = position.reference
  }
  const refreshDocument = () => {
    const follow = nearBottom()
    reference.updateLength()
    if (follow) messages.scrollTop = messages.scrollHeight
  }
  return { ...handle, refreshDocument }
}
