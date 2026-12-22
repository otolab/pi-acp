import { RequestError } from '@agentclientprotocol/sdk'

const MAX_DIAGNOSTIC_LENGTH = 512
const FALLBACK = 'Pi prompt failed; diagnostic unavailable'

/**
 * Pi's provider formatter can put a JSON response (including metadata.raw) in
 * errorMessage, sometimes followed by an additional raw body. Only extract a
 * known message field, never copy that response or an exception object.
 */
function structuredDiagnostic(text: string, depth = 0): string | undefined {
  if (depth > 3) return undefined
  const firstLine = text.split(/\r?\n/, 1)[0]!.trim()
  const start = firstLine.indexOf('{')
  if (start < 0) return undefined
  const prefix = firstLine.slice(0, start).trim()
  // Pi's formatter uses either "<status>: <body>", an SDK's
  // "<status> <body>", or "<label> (<status>): <body>".
  if (prefix && !/^(?:[1-5]\d\d:?|[^:{}\r\n]{1,80} \([1-5]\d\d\):)$/.test(prefix)) return undefined

  let parsed: unknown
  try { parsed = JSON.parse(firstLine.slice(start)) } catch { return undefined }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const record = parsed as { message?: unknown; error?: unknown }
  const inner = record.error && typeof record.error === 'object' && !Array.isArray(record.error)
    ? (record.error as { message?: unknown }).message
    : undefined
  const candidate = typeof inner === 'string' ? inner : record.message
  if (typeof candidate !== 'string') return undefined
  // A message may itself carry another encoded response. Extract its message
  // in the same way or fail closed rather than forwarding an inseparable body.
  if (candidate.includes('{')) return structuredDiagnostic(candidate, depth + 1)
  return oneLineDiagnostic(candidate)
}

function oneLineDiagnostic(text: string): string | undefined {
  const trimmed = text.trim()
  if (!trimmed || /[\r\n{}]/.test(trimmed)) return undefined
  const clean = Array.from(trimmed, char => {
    const code = char.codePointAt(0)!
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : char
  }).join('').replace(/\s+/g, ' ')
  const chars = Array.from(clean)
  return chars.length <= MAX_DIAGNOSTIC_LENGTH
    ? clean
    : `${chars.slice(0, MAX_DIAGNOSTIC_LENGTH - 1).join('')}…`
}

function diagnosticFrom(input: unknown): string | undefined {
  const fromRpc = input instanceof Error
  if (!fromRpc && typeof input !== 'string') return undefined
  let text = (fromRpc ? input.message : input as string).trim()
  if (!text) return undefined

  // PiRpcProcess distinguishes its RPC error field from its JSON data fallback
  // with this prefix; do not forward arbitrary exception objects.
  const promptPrefix = 'pi prompt failed: '
  const isPromptRpcError = fromRpc && text.startsWith(promptPrefix)
  if (isPromptRpcError) text = text.slice(promptPrefix.length).trim()

  if (text.includes('{')) return structuredDiagnostic(text)
  if (['[', '{', '"', '<'].some(prefix => text.startsWith(prefix))) return undefined
  if (isPromptRpcError) return oneLineDiagnostic(text)

  // These are recognizable diagnostic forms, not arbitrary provider response
  // bodies. Unstructured inputs whose boundary is unclear use the fallback.
  if (/^(?:[1-5]\d\d\s+)?[\w.]*Error:\s+/.test(text) ||
      /^Provider finish_reason: [\w-]+$/.test(text) ||
      /^pi process exited \(code=(?:\d+|null), signal=(?:[A-Z0-9]+|null)\)$/.test(text)) {
    return oneLineDiagnostic(text)
  }
  return undefined
}

export function promptFailure(diagnostic: unknown, authError?: RequestError | null): RequestError {
  const data = {
    ...(authError?.data && typeof authError.data === 'object' ? authError.data : {}),
    piAcp: { kind: 'prompt_failure' }
  }
  if (authError) return new RequestError(authError.code, authError.message, data)
  return RequestError.internalError(data, diagnosticFrom(diagnostic) ?? FALLBACK)
}
