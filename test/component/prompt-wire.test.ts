import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough, Readable, Writable } from 'node:stream'
import { AgentSideConnection, ndJsonStream } from '@agentclientprotocol/sdk'
import { PiAcpAgent } from '../../src/acp/agent.js'
import { PiAcpSession } from '../../src/acp/session.js'
import { FakePiRpcProcess } from '../helpers/fakes.js'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(ok => { resolve = ok })
  return { promise, resolve }
}

function wireFixture() {
  const input = new PassThrough()
  const output = new PassThrough()
  const proc = new FakePiRpcProcess()
  const promptStarted = deferred<void>()
  const cancelled = deferred<void>()
  proc.prompt = async () => { promptStarted.resolve() }
  proc.abort = async () => { cancelled.resolve() }

  const response = deferred<any>()
  let buffer = ''
  output.setEncoding('utf8')
  output.on('data', (chunk: string) => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      const msg = JSON.parse(line)
      if (msg.id === 1) response.resolve(msg)
    }
  })

  const stream = ndJsonStream(Writable.toWeb(output) as any, Readable.toWeb(input) as any)
  new AgentSideConnection(conn => {
    const agent = new PiAcpAgent(conn)
    const session = new PiAcpSession({
      sessionId: 's1', cwd: process.cwd(), mcpServers: [], proc: proc as any, conn, fileCommands: []
    })
    ;(agent as any).sessions.sessions.set('s1', session)
    return agent
  }, stream)

  return {
    proc, response: response.promise, promptStarted: promptStarted.promise, cancelled: cancelled.promise,
    send(message: object) { input.write(`${JSON.stringify(message)}\n`) },
    close() { input.end(); output.end() }
  }
}

function promptRequest() {
  return { jsonrpc: '2.0', id: 1, method: 'session/prompt', params: {
    sessionId: 's1', prompt: [{ type: 'text', text: 'fixture' }]
  } }
}

test('ACP wire carries the diagnostic and marker as an error, not end_turn', async () => {
  const wire = wireFixture()
  try {
    wire.send(promptRequest())
    await wire.promptStarted
    const reason = "litellm.UnsupportedParamsError: vertex_ai does not support parameters: ['prompt_cache_key']"
    wire.proc.emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'error',
      errorMessage: `400 ${JSON.stringify({ message: reason, metadata: { raw: 'RAW_BODY_SENTINEL' } })}` } } as any)
    wire.proc.emit({ type: 'agent_settled' } as any)
    const response = await wire.response
    assert.equal(response.result, undefined)
    assert.equal(response.error.code, -32603)
    assert.match(response.error.message, /vertex_ai does not support parameters: \['prompt_cache_key'\]/)
    assert.doesNotMatch(JSON.stringify(response), /RAW_BODY_SENTINEL/)
    assert.deepEqual(response.error.data, { piAcp: { kind: 'prompt_failure' } })
  } finally { wire.close() }
})

test('ACP wire carries a prompt RPC rejection and its diagnostic', async () => {
  const wire = wireFixture()
  try {
    wire.proc.prompt = async () => { throw new Error('pi prompt failed: fixture input is too long') }
    wire.send(promptRequest())
    const response = await wire.response
    assert.equal(response.result, undefined)
    assert.equal(response.error.code, -32603)
    assert.match(response.error.message, /fixture input is too long/)
    assert.deepEqual(response.error.data, { piAcp: { kind: 'prompt_failure' } })
  } finally { wire.close() }
})

test('ACP wire keeps normal completion as end_turn', async () => {
  const wire = wireFixture()
  try {
    wire.send(promptRequest())
    await wire.promptStarted
    wire.proc.emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } } as any)
    wire.proc.emit({ type: 'agent_settled' } as any)
    const response = await wire.response
    assert.equal(response.result.stopReason, 'end_turn')
    assert.equal(response.error, undefined)
  } finally { wire.close() }
})

test('ACP wire keeps cancellation before settled as cancelled', async () => {
  const wire = wireFixture()
  try {
    wire.send(promptRequest())
    await wire.promptStarted
    wire.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: 's1' } })
    await wire.cancelled
    wire.proc.emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: 'fixture' } } as any)
    wire.proc.emit({ type: 'agent_settled' } as any)
    const response = await wire.response
    assert.equal(response.result.stopReason, 'cancelled')
    assert.equal(response.error, undefined)
  } finally { wire.close() }
})
