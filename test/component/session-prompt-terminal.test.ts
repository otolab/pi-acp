import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RequestError } from '@agentclientprotocol/sdk'
import { PiAcpSession } from '../../src/acp/session.js'
import { asAgentConn, FakeAgentSideConnection, FakePiRpcProcess } from '../helpers/fakes.js'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}

function fixture() {
  const proc = new FakePiRpcProcess()
  const conn = new FakeAgentSideConnection()
  const session = new PiAcpSession({
    sessionId: 's1', cwd: process.cwd(), mcpServers: [], proc: proc as any,
    conn: asAgentConn(conn), fileCommands: []
  })
  return { session, proc, conn }
}

function assistant(proc: FakePiRpcProcess, stopReason: string, errorMessage?: string) {
  proc.emit({ type: 'message_end', message: { role: 'assistant', stopReason, errorMessage } } as any)
}

function settled(proc: FakePiRpcProcess) {
  proc.emit({ type: 'agent_settled' } as any)
}

function isMarkedFailure(error: unknown): boolean {
  assert.ok(error instanceof RequestError)
  assert.equal(error.code, -32603)
  assert.deepEqual(error.data, { piAcp: { kind: 'prompt_failure' } })
  return true
}

test('final assistant failure is marked, then the next normal turn is unaffected', async () => {
  const { session, proc } = fixture()
  const first = session.prompt('first')
  const rejected = assert.rejects(first, isMarkedFailure)
  assistant(proc, 'error', 'fixture model failure')
  settled(proc)
  await rejected

  const second = session.prompt('second')
  assistant(proc, 'stop')
  settled(proc)
  assert.equal(await second, 'end_turn')
})

test('intermediate assistant error is not final if retry succeeds', async () => {
  const { session, proc } = fixture()
  const prompt = session.prompt('retry')
  let completed = false
  void prompt.then(() => { completed = true })
  assistant(proc, 'error', 'fixture temporary failure')
  proc.emit({ type: 'agent_end' } as any)
  await Promise.resolve()
  assert.equal(completed, false)
  assistant(proc, 'stop')
  settled(proc)
  assert.equal(await prompt, 'end_turn')
})

test('cancel before settled wins over the assistant error', async () => {
  const { session, proc } = fixture()
  const prompt = session.prompt('first')
  assistant(proc, 'error', 'fixture model failure')
  await session.cancel()
  settled(proc)
  assert.equal(await prompt, 'cancelled')
})

test('settled failure cannot be overwritten by late cancel while usage is pending', async () => {
  const { session, proc } = fixture()
  const stats = deferred<any>()
  proc.getSessionStats = () => stats.promise
  const prompt = session.prompt('first')
  const rejected = assert.rejects(prompt, isMarkedFailure)
  assistant(proc, 'error', 'fixture model failure')
  settled(proc)
  await session.cancel()
  stats.resolve({})
  await rejected
})

test('normal settled result cannot be overwritten by late cancel while usage is pending', async () => {
  const { session, proc } = fixture()
  const stats = deferred<any>()
  proc.getSessionStats = () => stats.promise
  const prompt = session.prompt('first')
  // Wait for the prompt acceptance before the settled event.
  await Promise.resolve()
  assistant(proc, 'stop')
  settled(proc)
  await session.cancel()
  stats.resolve({})
  assert.equal(await prompt, 'end_turn')
})

test('RPC rejection is fixed before a late cancel during notification flush', async () => {
  const { session, proc, conn } = fixture()
  const rpc = deferred<void>()
  const flush = deferred<void>()
  proc.prompt = () => rpc.promise
  conn.sessionUpdate = async () => { await flush.promise }
  const prompt = session.prompt('first')
  const rejected = assert.rejects(prompt, isMarkedFailure)
  rpc.reject(new Error('fixture prompt failure'))
  await Promise.resolve()
  await session.cancel()
  flush.resolve()
  await rejected
})

test('cancel before RPC rejection is still cancelled', async () => {
  const { session, proc } = fixture()
  const rpc = deferred<void>()
  proc.prompt = () => rpc.promise
  const prompt = session.prompt('first')
  await session.cancel()
  rpc.reject(new Error('fixture prompt failure'))
  assert.equal(await prompt, 'cancelled')
})

test('normal settled waits for acceptance and rejection wins over a late cancel', async () => {
  const { session, proc } = fixture()
  const rpc = deferred<void>()
  proc.prompt = () => rpc.promise
  const prompt = session.prompt('first')
  const rejected = assert.rejects(prompt, isMarkedFailure)
  let completed = false
  void prompt.then(() => { completed = true }, () => { completed = true })
  settled(proc)
  await Promise.resolve()
  assert.equal(completed, false)
  await session.cancel()
  rpc.reject(new Error('fixture prompt failure'))
  await rejected
})

test('normal settled waits for acceptance and retains success after a late cancel', async () => {
  const { session, proc } = fixture()
  const rpc = deferred<void>()
  proc.prompt = () => rpc.promise
  const prompt = session.prompt('first')
  settled(proc)
  await session.cancel()
  rpc.resolve()
  assert.equal(await prompt, 'end_turn')
})

test('duplicate settled events do not finish or start a queued turn twice', async () => {
  const { session, proc } = fixture()
  const stats = deferred<any>()
  let calls = 0
  proc.getSessionStats = () => ++calls === 1 ? stats.promise : Promise.resolve({})
  const first = session.prompt('first')
  const second = session.prompt('second')
  await Promise.resolve()
  settled(proc)
  settled(proc)
  assert.equal(proc.prompts.length, 1)
  stats.resolve({})
  assert.equal(await first, 'end_turn')
  assert.equal(proc.prompts.length, 2)
  settled(proc)
  assert.equal(await second, 'end_turn')
  assert.equal(calls, 2)
})

test('late rejection for an already failed turn cannot affect the next turn', async () => {
  const { session, proc } = fixture()
  const firstRpc = deferred<void>()
  let calls = 0
  proc.prompt = () => ++calls === 1 ? firstRpc.promise : Promise.resolve()
  const first = session.prompt('first')
  const rejected = assert.rejects(first, isMarkedFailure)
  assistant(proc, 'error', 'fixture model failure')
  settled(proc)
  await rejected
  const second = session.prompt('second')
  firstRpc.reject(new Error('fixture late failure'))
  await Promise.resolve()
  settled(proc)
  assert.equal(await second, 'end_turn')
})

test('RPC authentication errors retain their code, message and auth methods', async () => {
  const { session, proc } = fixture()
  proc.prompt = () => Promise.reject(new Error('Missing API key'))
  await assert.rejects(session.prompt('first'), (error: unknown) => {
    assert.ok(error instanceof RequestError)
    assert.equal(error.code, -32000)
    assert.match(error.message, /Authentication required/)
    assert.ok(Array.isArray((error.data as any).authMethods))
    assert.deepEqual((error.data as any).piAcp, { kind: 'prompt_failure' })
    return true
  })
})
