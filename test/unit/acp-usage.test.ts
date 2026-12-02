import test from 'node:test'
import assert from 'node:assert/strict'
import { addPiUsage, createUsageTotals, toAcpUsage } from '../../src/acp/usage.js'

test('toAcpUsage: returns undefined when no usage was reported', () => {
  const t = createUsageTotals()
  assert.equal(addPiUsage(t, undefined), false)
  assert.equal(addPiUsage(t, { input: 'x', output: -1, cacheRead: NaN }), false)
  assert.equal(toAcpUsage(t), undefined)
})

test('toAcpUsage: treats all-zero usage as unmeasured rather than zero tokens', () => {
  const t = createUsageTotals()
  const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } }
  assert.equal(addPiUsage(t, zero), false)
  assert.equal(addPiUsage(t, { ...zero, reasoning: 0 }), false)
  assert.equal(toAcpUsage(t), undefined)
})

test('toAcpUsage: counts reasoning-only usage as measured', () => {
  const t = createUsageTotals()
  assert.equal(addPiUsage(t, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, reasoning: 3 }), true)
  assert.deepEqual(toAcpUsage(t), {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    thoughtTokens: 3
  })
})

test('toAcpUsage: flags partially measured turns in _meta', () => {
  const t = createUsageTotals()
  addPiUsage(t, { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 })
  addPiUsage(t, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 })
  addPiUsage(t, undefined)
  assert.deepEqual(toAcpUsage(t), {
    totalTokens: 15,
    inputTokens: 10,
    outputTokens: 5,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    _meta: { piAcp: { usageComplete: false, measuredMessages: 1, unmeasuredMessages: 2 } }
  })
})

test('toAcpUsage: maps and sums fields, omitting thoughtTokens without reasoning', () => {
  const t = createUsageTotals()
  addPiUsage(t, { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, totalTokens: 18 })
  addPiUsage(t, { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 0 })
  assert.deepEqual(toAcpUsage(t), {
    totalTokens: 20,
    inputTokens: 11,
    outputTokens: 6,
    cachedReadTokens: 2,
    cachedWriteTokens: 1
  })
})

test('toAcpUsage: includes thoughtTokens when reasoning is reported and ignores invalid fields', () => {
  const t = createUsageTotals()
  addPiUsage(t, { input: 3, output: 4, reasoning: 2, cacheRead: -5, totalTokens: Infinity })
  assert.deepEqual(toAcpUsage(t), {
    totalTokens: 7,
    inputTokens: 3,
    outputTokens: 4,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    thoughtTokens: 2
  })
})
