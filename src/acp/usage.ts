import type { Usage } from '@agentclientprotocol/sdk'

export type PiUsageTotals = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  reasoning: number
  totalTokens: number
  hasReasoning: boolean
  measuredMessages: number
  unmeasuredMessages: number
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
    measuredMessages: 0,
    unmeasuredMessages: 0
  }
}

function validNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined
}

/**
 * Adds a pi assistant message usage into totals. Returns false if the usage was not measured.
 *
 * pi providers initialize every counter to 0 and only overwrite them when the API reports
 * usage, so an all-zero usage means "not reported", not "zero tokens".
 */
export function addPiUsage(totals: PiUsageTotals, usage: unknown): boolean {
  const u = usage && typeof usage === 'object' ? (usage as Record<string, unknown>) : {}
  const input = validNumber(u.input) ?? 0
  const output = validNumber(u.output) ?? 0
  const cacheRead = validNumber(u.cacheRead) ?? 0
  const cacheWrite = validNumber(u.cacheWrite) ?? 0
  const total = validNumber(u.totalTokens) ?? 0
  const reasoning = validNumber(u.reasoning)

  if (input + output + cacheRead + cacheWrite + total + (reasoning ?? 0) === 0) {
    totals.unmeasuredMessages += 1
    return false
  }

  totals.input += input
  totals.output += output
  totals.cacheRead += cacheRead
  totals.cacheWrite += cacheWrite
  totals.totalTokens += total || input + output + cacheRead + cacheWrite
  if (reasoning !== undefined) {
    totals.reasoning += reasoning
    totals.hasReasoning = true
  }
  totals.measuredMessages += 1
  return true
}

/**
 * Returns undefined when no assistant message in the turn reported usage, so clients can
 * tell "unknown" apart from a real zero. When only some messages were measured, the totals
 * are a lower bound and `_meta.piAcp` carries the measured/unmeasured message counts.
 */
export function toAcpUsage(totals: PiUsageTotals): Usage | undefined {
  if (totals.measuredMessages === 0) return undefined
  const usage: Usage = {
    totalTokens: totals.totalTokens,
    inputTokens: totals.input,
    outputTokens: totals.output,
    cachedReadTokens: totals.cacheRead,
    cachedWriteTokens: totals.cacheWrite
  }
  if (totals.hasReasoning) usage.thoughtTokens = totals.reasoning
  if (totals.unmeasuredMessages > 0) {
    usage._meta = {
      piAcp: {
        usageComplete: false,
        measuredMessages: totals.measuredMessages,
        unmeasuredMessages: totals.unmeasuredMessages
      }
    }
  }
  return usage
}
