import type { Usage } from '@agentclientprotocol/sdk'

export type PiUsageTotals = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  reasoning: number
  totalTokens: number
  hasReasoning: boolean
  messages: number
}

export function createUsageTotals(): PiUsageTotals {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    totalTokens: 0,
    hasReasoning: false,
    messages: 0
  }
}

function validNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
}

/** Adds a pi assistant message usage into totals. Returns false if the usage was unusable. */
export function addPiUsage(totals: PiUsageTotals, usage: unknown): boolean {
  if (!usage || typeof usage !== 'object') return false
  const u = usage as Record<string, unknown>
  const input = validNumber(u.input)
  const output = validNumber(u.output)
  const cacheRead = validNumber(u.cacheRead)
  const cacheWrite = validNumber(u.cacheWrite)
  const reasoning = validNumber(u.reasoning)
  const total = validNumber(u.totalTokens)
  if ([input, output, cacheRead, cacheWrite, reasoning, total].every(v => v === undefined)) return false

  const i = input ?? 0
  const o = output ?? 0
  const cr = cacheRead ?? 0
  const cw = cacheWrite ?? 0
  totals.input += i
  totals.output += o
  totals.cacheRead += cr
  totals.cacheWrite += cw
  totals.totalTokens += total ? total : i + o + cr + cw
  if (reasoning !== undefined) {
    totals.reasoning += reasoning
    totals.hasReasoning = true
  }
  totals.messages += 1
  return true
}

export function toAcpUsage(totals: PiUsageTotals): Usage | undefined {
  if (totals.messages === 0) return undefined
  const usage: Usage = {
    totalTokens: totals.totalTokens,
    inputTokens: totals.input,
    outputTokens: totals.output,
    cachedReadTokens: totals.cacheRead,
    cachedWriteTokens: totals.cacheWrite
  }
  if (totals.hasReasoning) usage.thoughtTokens = totals.reasoning
  return usage
}
