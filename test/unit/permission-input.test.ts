import assert from 'node:assert/strict'
import { test } from 'node:test'
import { convertSelectPermission, permissionInputNamespace } from '../../src/acp/permission-input.js'

const input = { code: `${'日本語\\n'.repeat(300)}END` }
const body = {
  version: 2,
  requestId: 'gate-1',
  executionId: 'child-1',
  toolName: 'read',
  parent: { status: 'known', executionId: 'parent' },
  input: { status: 'available', payload: JSON.stringify(input) }
}
const frame = (display: string, value: unknown, version = 2) => {
  const bytes = Buffer.from(JSON.stringify(value), 'utf8')
  return `${display.replaceAll('\\', '\\\\').replaceAll('@@ENS-', '\\@@ENS-')}\n@@ENS-DATA@@\n${bytes.toString('base64')}\n@@ENS-END v=${version} bytes=${bytes.length}@@`
}
const decoy = frame('decoy', { ...body, requestId: 'wrong' })
const display = `Permission Required\n${decoy}`
const title = frame(display, body)
const call = (outer: string, inner = outer) => ({
  toolCallId: 'pi-ui-id',
  title: outer,
  kind: 'other' as const,
  status: 'pending' as const,
  rawInput: { method: 'select', title: inner, options: ['No', 'Yes'] }
})
const native = { [permissionInputNamespace]: body }

test('same select moves strict v2 body to request metadata and escapes nested marker', () => {
  const result = convertSelectPermission(call(title))
  assert.deepEqual(result._meta, native)
  assert.equal(result.toolCall.title, display.replaceAll('@@ENS-', '\\@@ENS-'))
  assert.equal(result.toolCall.rawInput.title, result.toolCall.title)
  assert.deepEqual(result.toolCall.rawInput.options, ['No', 'Yes'])
  assert.equal(result.toolCall.toolCallId, 'pi-ui-id')
  assert.equal(result.toolCall.title.includes(Buffer.from(JSON.stringify(body)).toString('base64')), false)
})

test('normal select, native metadata, conflicts, malformed frames and mismatches', () => {
  const plain = call('normal')
  assert.deepEqual(convertSelectPermission(plain), { toolCall: plain })
  assert.deepEqual(convertSelectPermission(plain, native), { toolCall: plain, _meta: native })
  for (const value of [
    native,
    { [permissionInputNamespace]: { ...body, requestId: 'other' } },
    { [permissionInputNamespace]: {} }
  ]) {
    assert.equal(convertSelectPermission(call(title), value)._meta, undefined)
  }
  for (const invalid of [
    title.slice(0, -1),
    title.replace(/v=2 bytes=(\d+)@@$/u, 'v=3 bytes=$1@@'),
    title.replace(/bytes=(\d+)@@$/u, (_m, n: string) => `bytes=${Number(n) + 1}@@`),
    frame(display, { ...body, extra: true }),
    frame(display, { ...body, input: { status: 'available', payload: '{"x":-0}' } })
  ]) {
    assert.equal(convertSelectPermission(call(invalid), native)._meta, undefined)
    assert.match(convertSelectPermission(call(invalid)).toolCall.title, /frame unavailable/)
  }
  assert.equal(convertSelectPermission(call(title, 'normal'), native)._meta, undefined)
  assert.equal(convertSelectPermission(call('normal', title), native)._meta, undefined)
  const failed = { ...body, input: { status: 'unavailable', reason: 'input_not_lossless_json' } }
  assert.deepEqual(convertSelectPermission(call(frame('Permission Required\nshort', failed)))._meta, {
    [permissionInputNamespace]: failed
  })
})
