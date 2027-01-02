import type { ConfirmedModel } from '../../shared/services'
import type { ChatThread, Turn } from './chatThread'
import { element } from './toolDialog'
import { estimateCharge, loadPlan, summarizeUsage, usageKey, type UsagePlan } from './tokenUsage'
import { usageDialog } from './usageDialog'
import '../styles/chatUsage.css'

const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 10 })
function amount(value: number) {
  return value > 0 && value < 1e-10 ? '< 0.0000000001' : decimal.format(value)
}

function renderReceipt(node: HTMLElement, turn: Turn, plan?: UsagePlan) {
  const usage = turn.error ? undefined : turn.usage
  if (!usage) {
    node.textContent = turn.error ? '用量未知 · 请求未完成' : '用量未知 · 服务未返回统计'
    return
  }
  const details = element('details')
  details.open = !!turn.usageExpanded
  const line = `输入 ${usage.input ?? '未知'} · 输出 ${usage.output ?? '未知'} · 共 ${usage.total ?? '未知'} Token`
  details.append(element('summary', line), element('div', turn.model))
  details.ontoggle = () => {
    if (!details.isConnected) return
    turn.usageExpanded = details.open
    if (details.open && details.matches(':focus-within')) details.scrollIntoView({ block: 'nearest' })
  }
  const parts = []
  if (usage.cacheHit !== undefined) parts.push(`缓存命中 ${usage.cacheHit}`)
  if (usage.cacheMiss !== undefined) parts.push(`未命中 ${usage.cacheMiss}`)
  if (usage.reasoning !== undefined) parts.push(`推理 ${usage.reasoning}`)
  if (parts.length) details.append(element('div', '其中 ' + parts.join(' · ')))
  const charge = estimateCharge(usage, plan)
  if (plan && charge) {
    const components = [`输入 ${amount(charge.input)}`]
    if (plan.cached !== undefined && plan.cached !== plan.input) components.push(`缓存命中 ${amount(charge.cached)}`)
    components.push(`输出 ${amount(charge.output)}`)
    details.append(element('div', `估算 ${plan.currency} ${amount(charge.total)}（${components.join(' + ')}）`))
  } else if (plan?.input !== undefined) details.append(element('div', '分项用量不足，无法估算费用。'))
  node.replaceChildren(details)
}

function tally(total?: number, missing = 0) {
  if (total === undefined) return '用量未知'
  return `${total} Token${missing ? ` · ${missing} 轮未知` : ''}`
}

export function chatUsage(thread: ChatThread, info: HTMLElement) {
  const { turns, plans } = thread
  const row = element('div', '', 'model-service-row')
  const button = element('button', '用量与费率', 'model-usage-button')
  button.type = 'button'
  button.setAttribute('aria-haspopup', 'dialog')
  button.title = '查看会话用量，设置费率和提醒'
  button.hidden = true
  row.append(info, button)
  const reminder = element('small', '', 'model-budget')
  reminder.setAttribute('role', 'status')
  reminder.hidden = true
  let target: ConfirmedModel | undefined, key = '', busy = false
  let dialog: HTMLDialogElement | undefined
  let ready = Promise.resolve()
  const rendered = new WeakMap<HTMLElement, UsagePlan | undefined>()

  function render() {
    const log = row.parentElement?.querySelector<HTMLElement>('.model-messages')
    const follow = log && log.scrollHeight - log.clientHeight - log.scrollTop < 2
    const stats = summarizeUsage(turns.filter(turn => turn.finished), plans)
    const count = stats.total === undefined ? '用量未知' :
      `累计 ${stats.total} Token${stats.missing ? ' · 部分未知' : ''}`
    button.textContent = stats.groups.size ? count : '用量与费率'
    button.setAttribute('aria-label', '用量与费率' + (stats.groups.size ? '，' + tally(stats.total, stats.missing) : ''))
    const group = target && stats.groups.get(target.model)
    const warnings = []
    if (group?.overLimit) warnings.push('Token')
    if (group?.overBudget) warnings.push('费用')
    reminder.hidden = !warnings.length
    reminder.textContent = warnings.length ? `本模型已达到 ${warnings.join(' 和')}提醒值` : ''
    if (!log) return
    const receipts = log.querySelectorAll<HTMLElement>(':scope > .assistant > .model-turn-usage')
    turns.forEach((turn, i) => {
      const node = receipts[i], plan = plans.get(turn.model)
      if (!node || !turn.finished || (rendered.has(node) && rendered.get(node) === plan)) return
      renderReceipt(node, turn, plan)
      rendered.set(node, plan)
    })
    if (follow) log.scrollTop = log.scrollHeight
  }

  function breakdown() {
    const totals = element('section', '', 'usage-totals')
    const stats = summarizeUsage(turns, plans)
    totals.append(element('strong', turns.length ? '本次对话 · ' + tally(stats.total, stats.missing) : '本次对话还没有问答'))
    for (const [model, group] of stats.groups) {
      const plan = plans.get(model)
      const line = element('div')
      line.append(element('span', model), element('span', tally(group.total, group.missing)))
      if (plan?.input !== undefined) {
        const fee = group.charge === undefined ? '费用未知' :
          `约 ${plan.currency} ${amount(group.charge)}${group.unpriced ? '（部分）' : ''}`
        line.append(element('span', fee))
      }
      totals.append(line)
    }
    totals.append(element('p', '仅统计本对话中服务已上报的用量，含旧版问答。缓存命中与推理已计入输入和输出。', 'tool-hint'))
    return totals
  }

  button.onclick = () => {
    if (!target || busy) return
    const { model } = target
    dialog = usageDialog(target, plans.get(model), breakdown(), next => {
      if (!key) throw new Error('本机无法保存费率。')
      try {
        if (next) localStorage.setItem(key, JSON.stringify(next))
        else localStorage.removeItem(key)
      } catch { throw new Error('设置未保存，请检查本机存储权限或空间。') }
      if (next) plans.set(model, next)
      else plans.delete(model)
      render()
    })
  }
  const close = () => { target = undefined; dialog?.close() }
  return {
    row, reminder, render, close,
    disable(value: boolean) { busy = value; button.disabled = busy || !key },
    connect(next?: ConfirmedModel) {
      close()
      target = next
      key = ''
      button.hidden = !next
      button.disabled = true
      render()
      if (!next) return
      ready = usageKey(next).then(value => {
        if (target !== next) return
        key = value
        const plan = loadPlan(key)
        if (plan) plans.set(next.model, plan)
        else plans.delete(next.model)
        button.disabled = busy
        render()
      }).catch(() => { button.title = '本机暂时无法读取费率' })
    },
    async includeUsage(model: string) {
      await ready
      return plans.get(model)?.includeUsage === true
    },
  }
}
