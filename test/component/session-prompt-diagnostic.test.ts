import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RequestError } from '@agentclientprotocol/sdk'
import { PiAcpSession } from '../../src/acp/session.js'
import { asAgentConn, FakeAgentSideConnection, FakePiRpcProcess } from '../helpers/fakes.js'

function fixture() {
  const proc = new FakePiRpcProcess()
  const session = new PiAcpSession({
    sessionId: 's1', cwd: process.cwd(), mcpServers: [], proc: proc as any,
    conn: asAgentConn(new FakeAgentSideConnection()), fileCommands: []
  })
  return { proc, session }
}

async function assistantFailure(errorMessage?: unknown): Promise<RequestError> {
  const { session, proc } = fixture()
  const prompt = session.prompt('first')
  proc.emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage } } as any)
  proc.emit({ type: 'agent_settled' } as any)
  try { await prompt } catch (error) {
    assert.ok(error instanceof RequestError)
    return error
  }
  throw new Error('expected prompt failure')
}

test('extracts the specific cause from Pi normalized JSON without raw metadata or trailing body', async () => {
  const reason = "litellm.UnsupportedParamsError: vertex_ai does not support parameters: ['prompt_cache_key']"
  const response = { error: { message: reason, metadata: { raw: 'RAW_METADATA_SENTINEL' } }, other: 'RAW_BODY_SENTINEL' }
  const error = await assistantFailure(`400 ${JSON.stringify(response)}\nRAW_TRAILING_SENTINEL`)
  assert.match(error.message, /vertex_ai does not support parameters: \['prompt_cache_key'\]/)
  assert.doesNotMatch(error.message, /RAW_METADATA_SENTINEL|RAW_BODY_SENTINEL|RAW_TRAILING_SENTINEL/)
  assert.deepEqual(error.data, { piAcp: { kind: 'prompt_failure' } })
})

test('handles the SDK message field and the Pi status-colon body format', async () => {
  const error = await assistantFailure(`400: ${JSON.stringify({ message: 'fixture model rejected input', raw: 'RAW_BODY_SENTINEL' })}`)
  assert.match(error.message, /fixture model rejected input/)
  assert.doesNotMatch(error.message, /RAW_BODY_SENTINEL/)
})

test('extracts a diagnostic from a nested encoded response without copying either body', async () => {
  const nested = JSON.stringify({ message: 'fixture nested cause', raw: 'RAW_INNER_SENTINEL' })
  const error = await assistantFailure(JSON.stringify({ message: `400 ${nested}`, raw: 'RAW_OUTER_SENTINEL' }))
  assert.match(error.message, /fixture nested cause/)
  assert.doesNotMatch(error.message, /RAW_INNER_SENTINEL|RAW_OUTER_SENTINEL/)
})

test('handles a recognizable exception-style diagnostic without copying a provider body', async () => {
  const error = await assistantFailure("litellm.UnsupportedParamsError: vertex_ai does not support parameters: ['prompt_cache_key']")
  assert.match(error.message, /vertex_ai does not support parameters: \['prompt_cache_key'\]/)
})

test('bounds long diagnostics and excludes control characters', async () => {
  const error = await assistantFailure(JSON.stringify({ message: `fixture\u001bdiagnostic ${'x'.repeat(900)}` }))
  const reason = error.message.replace(/^Internal error: /, '')
  assert.ok(Array.from(reason).length <= 512)
  assert.equal(reason.includes(String.fromCharCode(27)), false)
  assert.ok(reason.endsWith('…'))
})

test('falls back when no diagnostic can be separated from an unknown response', async () => {
  for (const value of [undefined, '', 'raw body\nRAW_TRAILING_SENTINEL', '{"payload":"RAW_BODY_SENTINEL"}', '400 {not valid JSON', { message: 'RAW_OBJECT_SENTINEL' }]) {
    const error = await assistantFailure(value)
    assert.equal(error.message, 'Internal error: Pi prompt failed; diagnostic unavailable')
    assert.doesNotMatch(error.message, /RAW_/)
  }
})

test('forwards a Pi prompt RPC diagnostic but not a response or exception object', async () => {
  const { session, proc } = fixture()
  const failure = Object.assign(new Error('pi prompt failed: fixture input is too long'), { response: 'RAW_BODY_SENTINEL' })
  proc.prompt = () => Promise.reject(failure)
  await assert.rejects(session.prompt('first'), (error: unknown) => {
    assert.ok(error instanceof RequestError)
    assert.match(error.message, /fixture input is too long/)
    assert.doesNotMatch(error.message, /RAW_BODY_SENTINEL/)
    return true
  })
})
