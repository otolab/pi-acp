import test from 'node:test'
import assert from 'node:assert/strict'
import { PiAcpSession } from '../../src/acp/session.js'
import { FakeAgentSideConnection, FakePiRpcProcess, asAgentConn } from '../helpers/fakes.js'

function createSession(conn: FakeAgentSideConnection, proc: FakePiRpcProcess): PiAcpSession {
  return new PiAcpSession({
    sessionId: 's1',
    cwd: process.cwd(),
    mcpServers: [],
    proc: proc as any,
    conn: asAgentConn(conn),
    fileCommands: []
  })
}

test('PiAcpSession: sums assistant message_end usage over a turn and resets per turn', async () => {
  const conn = new FakeAgentSideConnection()
  const proc = new FakePiRpcProcess()
  const session = createSession(conn, proc)

  const first = session.promptWithUsage('hello')
  proc.emit({ type: 'agent_start' })
  proc.emit({ type: 'message_end', message: { role: 'user', usage: { input: 999, output: 999 } } })
  proc.emit({
    type: 'message_end',
    message: { role: 'assistant', usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, totalTokens: 18 } }
  })
  proc.emit({
    type: 'message_end',
    message: { role: 'assistant', usage: { input: 20, output: 7, cacheRead: 0, cacheWrite: 0, totalTokens: 27 } }
  })
  proc.emit({ type: 'agent_end' })
  proc.emit({ type: 'agent_settled' })

  assert.deepEqual(await first, {
    stopReason: 'end_turn',
    usage: { totalTokens: 45, inputTokens: 30, outputTokens: 12, cachedReadTokens: 2, cachedWriteTokens: 1 }
  })

  const second = session.promptWithUsage('again')
  proc.emit({ type: 'agent_start' })
  proc.emit({
    type: 'message_end',
    message: { role: 'assistant', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 } }
  })
  proc.emit({ type: 'agent_end' })
  proc.emit({ type: 'agent_settled' })
  assert.deepEqual(await second, { stopReason: 'end_turn', usage: undefined })
})
