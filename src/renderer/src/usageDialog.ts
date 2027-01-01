import type { ConfirmedModel } from '../../shared/services'
import { element, input, toolDialog } from './toolDialog'
import { validPlan, type UsagePlan } from './tokenUsage'

function menu(label: string, name: string, items: [string, string][], selected: string) {
  const wrap = element('label', label, 'tool-field')
  const field = element('select')
  field.name = name
  for (const [value, title] of items) field.add(new Option(title, value))
  field.value = selected
  wrap.append(field)
  return { wrap, field }
}

export function usageDialog(target: ConfirmedModel, plan: UsagePlan | undefined, totals: HTMLElement,
  save: (next?: UsagePlan) => void) {
  const d = toolDialog('用量与费率')
  d.dialog.classList.add('usage-dialog')
  const currency = menu('币种', 'currency', [['CNY', '人民币 CNY'], ['USD', '美元 USD']], plan?.currency ?? 'CNY')
  const unit = menu('计价单位', 'unit', [['1000000', '每百万 Token'], ['1000', '每千 Token']], String(plan?.unit ?? 1000000))
  const number = (name: 'input' | 'cached' | 'output' | 'limit' | 'budget', label: string, placeholder: string) => {
    const control = input(label, plan?.[name]?.toString() ?? '', 'number')
    const field = control.field
    field.name = name
    field.min = name === 'limit' ? '1' : '0'
    field.step = name === 'limit' ? '1' : 'any'
    field.placeholder = placeholder
    const value = () => field.validity.badInput ? NaN : field.value ? field.valueAsNumber : undefined
    return { ...control, value }
  }
  const prompt = number('input', '普通输入', '选填')
  const cached = number('cached', '缓存命中输入', '同普通输入')
  const output = number('output', '输出（含推理）', '选填')
  const limit = number('limit', 'Token 提醒', '不限')
  const budget = number('budget', '费用提醒', '不限')
  const billing = element('div', '', 'tool-row')
  billing.append(currency.wrap, unit.wrap)
  const rates = element('div', '', 'tool-row')
  rates.append(prompt.wrap, cached.wrap, output.wrap)
  const limits = element('div', '', 'tool-row')
  limits.append(limit.wrap, budget.wrap)
  const include = input('随问询请求用量统计', '', 'checkbox')
  include.field.name = 'includeUsage'
  include.field.checked = !!plan?.includeUsage
  include.wrap.classList.add('usage-request')
  const heading = element('h3', target.model)
  heading.append(element('small', new URL(target.endpoint).host))
  const hint = (text: string) => element('p', text, 'tool-hint')
  d.body.append(totals, heading, billing, rates,
    hint('费率留空时只统计 Token。保存后会按新费率重新估算当前对话中该模型的费用。'),
    limits, hint('达到本对话中该模型的提醒值时会在侧栏提示。留空关闭提醒。'))
  if (target.provider === 'compatible') d.body.append(include.wrap,
    hint('服务未主动返回用量时可尝试开启。若网关不支持此选项，请关闭后重试。'))
  const apply = (next?: UsagePlan) => {
    save(next)
    d.dialog.close()
  }
  d.button('清除设置', () => apply()).classList.add('usage-clear')
  d.button('保存设置', () => {
    const next = {
      currency: currency.field.value, unit: Number(unit.field.value),
      input: prompt.value(), cached: cached.value(), output: output.value(),
      limit: limit.value(), budget: budget.value(),
      includeUsage: target.provider === 'compatible' && include.field.checked,
    }
    if (!validPlan(next)) {
      if (next.limit !== undefined && (!Number.isSafeInteger(next.limit) || next.limit <= 0)) throw new Error('Token 提醒需填写正整数。')
      if (next.budget !== undefined && !(next.budget > 0)) throw new Error('费用提醒需大于零。')
      throw new Error('请同时填写普通输入和输出费率，金额不能为负。仅统计用量时请留空费率及费用提醒。')
    }
    apply(next)
  }).classList.add('tool-primary')
  return d.dialog
}
