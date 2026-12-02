import test from 'node:test'
import assert from 'node:assert/strict'
import { addPiUsage, createUsageTotals, toAcpUsage } from '../../src/acp/usage.js'

test('toAcpUsage: returns undefined when no usage was reported', () => {
  const t = createUsageTotals()
  assert.equal(addPiUsage(t, undefined), false)
  assert.equal(addPiUsage(t, { input: 'x', output: -1, cacheRead: NaN }), false)
  assert.equal(toAcpUsage(t), undefined)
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
