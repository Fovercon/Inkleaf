import type { ConfirmedModel, TokenUsage } from '../../shared/services'

/** Prices are per unit. A missing cached rate uses the ordinary input price. */
export interface UsagePlan {
  currency: 'CNY' | 'USD'
  unit: 1000 | 1000000
  input?: number
  cached?: number
  output?: number
  budget?: number
  limit?: number
  includeUsage?: boolean
}

export function validPlan(value: unknown): value is UsagePlan {
  if (!value || typeof value !== 'object') return false
  const p = value as UsagePlan
  if (!['CNY', 'USD'].includes(p.currency) || ![1000, 1000000].includes(p.unit)) return false
  if (p.includeUsage !== undefined && typeof p.includeUsage !== 'boolean') return false
  if (p.limit !== undefined && (!Number.isSafeInteger(p.limit) || p.limit <= 0)) return false
  if (p.input === undefined && p.output === undefined) return p.cached === undefined && p.budget === undefined
  const price = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER
  return price(p.input) && price(p.output) && (p.cached === undefined || price(p.cached)) &&
    (p.budget === undefined || (price(p.budget) && p.budget > 0))
}

// Persist only user-entered preferences. Don't put service paths, model names,
// document contents, requests or usage history into localStorage.
export async function usageKey(target: ConfirmedModel) {
  const id = JSON.stringify([target.provider, target.endpoint, target.model])
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id))
  return 'inkleaf.chat.cost.v1.' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

export function loadPlan(key: string): UsagePlan | undefined {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (validPlan(value)) return value
  } catch { /* Missing or unreadable preferences must never block a question. */ }
}

export function estimateCharge(usage?: TokenUsage, plan?: UsagePlan) {
  if (plan?.input === undefined || plan.output === undefined || usage?.input === undefined || usage.output === undefined) return
  const split = plan.cached !== undefined && plan.cached !== plan.input
  if (split && usage.input && usage.cacheHit === undefined) return
  const hits = split ? usage.cacheHit ?? 0 : 0
  if (hits > usage.input) return
  const input = (usage.input - hits) * plan.input
  const cached = hits * (plan.cached ?? plan.input)
  const output = usage.output * plan.output
  return { input: input / plan.unit, cached: cached / plan.unit, output: output / plan.unit,
    total: (input + cached + output) / plan.unit }
}

interface Count { total?: number; missing: number }
interface Group extends Count {
  charge?: number
  unpriced: number
  overLimit: boolean
  overBudget: boolean
}

function add(target: Count, total?: number) {
  if (total === undefined) target.missing++
  else target.total = (target.total ?? 0) + total
}

interface Sample { model: string; usage?: TokenUsage; error?: string }

/** Derive totals from the transcript, never from chunk events or rerenders. */
export function summarizeUsage(turns: Sample[], plans: Map<string, UsagePlan>) {
  const counts: Count = { missing: 0 }
  const groups = new Map<string, Group>()
  for (const turn of turns) {
    const { model } = turn
    const plan = plans.get(model)
    const group: Group = groups.get(model) ?? { missing: 0, unpriced: 0, overLimit: false, overBudget: false }
    const usage = turn.error ? undefined : turn.usage
    add(counts, usage?.total)
    add(group, usage?.total)
    const fee = estimateCharge(usage, plan)
    if (fee) group.charge = (group.charge ?? 0) + fee.total
    else group.unpriced++
    group.overLimit = plan?.limit !== undefined && group.total !== undefined && group.total >= plan.limit
    group.overBudget = plan?.budget !== undefined && group.charge !== undefined &&
      group.charge >= plan.budget * (1 - Number.EPSILON * 4)
    groups.set(model, group)
  }
  return { ...counts, groups }
}
