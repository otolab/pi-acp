export const permissionInputNamespace = 'org.agents-ensemble.permission-input'

type RecordValue = Record<string, unknown>

function record(value: unknown): RecordValue | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as RecordValue) : undefined
}

function candidate(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    (/(?:^|\n)@@ENS-DATA@@[ \t\r]*(?:\n|$)/u.test(value) ||
      /(?:^|\n)@@ENS-END(?:[ \t]|$)/u.test(value) ||
      /(?:^|\n)@@ENS-[^\n]{0,120}\n[A-Za-z0-9+/]{32,}={0,2}(?:\n|$)/u.test(value))
  )
}

function jsonObject(value: unknown): boolean {
  if (typeof value !== 'string') return false
  try {
    const parsed: unknown = JSON.parse(value)
    return !!record(parsed) && JSON.stringify(parsed) === value
  } catch {
    return false
  }
}

function validV2(value: unknown): value is RecordValue {
  const body = record(value)
  if (
    !body ||
    body.version !== 2 ||
    Object.keys(body).sort().join(',') !== 'executionId,input,parent,requestId,toolName,version' ||
    typeof body.requestId !== 'string' ||
    !body.requestId.trim() ||
    typeof body.executionId !== 'string' ||
    !body.executionId.trim() ||
    typeof body.toolName !== 'string' ||
    !body.toolName.trim()
  )
    return false
  const parent = record(body.parent)
  if (
    !parent ||
    !(
      (Object.keys(parent).sort().join(',') === 'status' &&
        (parent.status === 'root' || parent.status === 'unavailable')) ||
      (Object.keys(parent).sort().join(',') === 'executionId,status' &&
        parent.status === 'known' &&
        typeof parent.executionId === 'string' &&
        !!parent.executionId.trim())
    )
  )
    return false
  const input = record(body.input)
  return (
    !!input &&
    ((Object.keys(input).sort().join(',') === 'reason,status' &&
      input.status === 'unavailable' &&
      input.reason === 'input_not_lossless_json') ||
      (Object.keys(input).sort().join(',') === 'payload,status' &&
        input.status === 'available' &&
        jsonObject(input.payload)))
  )
}

function parseTitle(title: string): { display: string; body: RecordValue; version: number } | undefined {
  try {
    const end = title.lastIndexOf('\n')
    const footer = /^@@ENS-END v=([12]) bytes=(0|[1-9]\d*)@@$/u.exec(title.slice(end + 1))
    if (end < 0 || !footer) return undefined
    const length = Number(footer[2])
    if (!Number.isSafeInteger(length) || length > title.length) return undefined
    const start = end - Math.ceil(length / 3) * 4
    const marker = '\n@@ENS-DATA@@\n'
    const markerStart = start - marker.length
    if (markerStart < 0 || title.slice(markerStart, start) !== marker) return undefined
    const escaped = title.slice(0, markerStart)
    const display = escaped.replace(/\\\\|\\@@ENS-/gu, match => (match === '\\\\' ? '\\' : '@@ENS-'))
    if (display.replaceAll('\\', '\\\\').replaceAll('@@ENS-', '\\@@ENS-') !== escaped) return undefined
    const encoded = title.slice(start, end)
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.length !== length || bytes.toString('base64') !== encoded) return undefined
    const json = bytes.toString('utf8')
    if (!Buffer.from(json, 'utf8').equals(bytes)) return undefined
    const body = record(JSON.parse(json))
    const version = Number(footer[1])
    if (!body || JSON.stringify(body) !== json || body.version !== version) return undefined
    if (
      version === 2
        ? !validV2(body)
        : Object.keys(body).sort().join(',') !== 'executionId,payload,requestId,version' ||
          typeof body.requestId !== 'string' ||
          !body.requestId.trim() ||
          typeof body.executionId !== 'string' ||
          !body.executionId.trim() ||
          !jsonObject(body.payload)
    )
      return undefined
    return { display, body, version }
  } catch {
    return undefined
  }
}

/** Translate one select; never repair conflicts from another candidate. */
export function convertSelectPermission<T extends { title: string; rawInput: RecordValue }>(
  toolCall: T,
  rpcMeta?: unknown
): { toolCall: T; _meta?: RecordValue } {
  const raw = toolCall.rawInput
  if (raw.method !== 'select') return { toolCall }
  const innerTitle = raw.title
  const equal = typeof innerTitle === 'string' && toolCall.title === innerTitle
  const hasCandidate = candidate(toolCall.title) || candidate(innerTitle)
  const parsed = equal ? parseTitle(toolCall.title) : undefined
  const prefix =
    typeof innerTitle === 'string' && innerTitle.startsWith('Permission Required (Subagent)\n')
      ? 'Permission Required (Subagent)\n'
      : typeof innerTitle === 'string' && innerTitle.startsWith('Permission Required\n')
        ? 'Permission Required\n'
        : ''
  // Escaped embedded markers cannot be mistaken for a second frame downstream.
  const visible = parsed
    ? parsed.display.replaceAll('@@ENS-', '\\@@ENS-')
    : `${prefix}[Permission input frame unavailable]`
  const safeToolCall =
    parsed || hasCandidate ? { ...toolCall, title: visible, rawInput: { ...raw, title: visible } } : toolCall
  if (!equal) return { toolCall: safeToolCall }
  const nativeContainer = record(rpcMeta)
  const hasNative = !!nativeContainer && Object.hasOwn(nativeContainer, permissionInputNamespace)
  if (hasNative && (parsed || hasCandidate)) return { toolCall: safeToolCall }
  if (hasNative) {
    const body = nativeContainer![permissionInputNamespace]
    return validV2(body)
      ? { toolCall: safeToolCall, _meta: { [permissionInputNamespace]: body } }
      : { toolCall: safeToolCall }
  }
  return parsed?.version === 2
    ? { toolCall: safeToolCall, _meta: { [permissionInputNamespace]: parsed.body } }
    : { toolCall: safeToolCall }
}
