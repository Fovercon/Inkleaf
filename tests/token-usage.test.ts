import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateCharge, summarizeUsage, validPlan, type UsagePlan } from '../src/renderer/src/tokenUsage'

const sample = { input: 120, output: 30, total: 150, cacheHit: 32, cacheMiss: 88, reasoning: 6 }
const plan: UsagePlan = { currency: 'CNY', unit: 1000000, input: 2, cached: 0.5, output: 8, budget: 0.0008 }
const turn = { model: 'reader', usage: sample }

test('cache discount applies only to hits and reasoning is part of output', () => {
  const bill = estimateCharge(sample, plan)!
  assert.equal(bill.input, 176 / 1e6)
  assert.equal(bill.cached, 16 / 1e6)
  assert.equal(bill.output, 240 / 1e6)
  assert.equal(bill.total, 432 / 1e6)
  assert.equal(estimateCharge(sample, { ...plan, unit: 1000 })?.total, 0.432)
  assert.equal(estimateCharge(sample, { ...plan, cached: undefined })?.total, 480 / 1e6)
})

test('missing usage, missing prices, explicit zero and unknown cache splits stay distinct', () => {
  assert.equal(estimateCharge(undefined, plan), undefined)
  assert.equal(estimateCharge(sample, undefined), undefined)
  assert.equal(estimateCharge({ total: 150 }, plan), undefined)
  assert.equal(estimateCharge({ input: 120, output: 30 }, plan), undefined)
  assert.equal(estimateCharge({ input: 120, output: 30 }, { ...plan, cached: undefined })?.total, 0.00048)
  assert.equal(estimateCharge({ input: 0, output: 0 }, plan)?.total, 0)
  const { total, missing } = summarizeUsage([{ model: 'reader' }], new Map())
  assert.equal(total, undefined)
  assert.equal(missing, 1)
  assert.equal(summarizeUsage([{ model: 'reader', usage: { total: 0 } }], new Map()).total, 0)
})

test('session totals span reference changes, isolate each model budget and count each turn once', () => {
  const plans = new Map([['reader', plan], ['writer', { ...plan, currency: 'USD' as const, unit: 1000 as const, budget: 1 }]])
  const turns = [turn, turn, { ...turn, model: 'writer' }, { ...turn, error: 'interrupted' }]
  for (let i = 0; i < 2; i++) {
    const stats = summarizeUsage(turns, plans)
    assert.equal(stats.total, 450)
    assert.equal(stats.missing, 1)
    assert.equal(stats.groups.get('reader')?.total, 300)
    assert.equal(stats.groups.get('reader')?.charge, 0.000864)
    assert.equal(stats.groups.get('reader')?.overBudget, true)
    assert.equal(stats.groups.get('writer')?.charge, 0.432)
    assert.equal(stats.groups.get('writer')?.overBudget, false)
  }
})

test('invalid local rates cannot silently become free calls or trigger a budget notification', () => {
  assert.ok(validPlan(plan))
  assert.ok(validPlan({ currency: 'USD', unit: 1000, limit: 150 }))
  for (const change of [{ currency: 'bad' }, { unit: 0 }, { input: undefined }, { cached: -1 }, { output: NaN },
    { limit: 1.5 }, { budget: 0 }, { output: '0' }, { input: Infinity }]) {
    assert.equal(validPlan({ ...plan, ...change }), false)
  }
})
