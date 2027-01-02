import { test } from 'node:test'
import assert from 'node:assert/strict'
import { modelPayload } from '../src/main/service-core'
import { ChatThread } from '../src/renderer/src/chatThread'

test('direct chat omits the entire reference message for both providers', () => {
  const request = { id: 'direct-123', action: 'chat' as const, question: '雨后为什么有彩虹？', text: '' }
  for (const provider of ['compatible', 'ollama'] as const) {
    const config = { provider, model: 'test' }
    const payload = modelPayload(config, request)
    assert.deepEqual(payload.messages.slice(1), [{ role: 'user', content: request.question }])
    assert.doesNotMatch(JSON.stringify(payload), /<reference>|引用材料/)
    for (const action of ['translate', 'explain', 'summarize'] as const) {
      assert.throws(() => modelPayload(config, { ...request, action }))
    }
    for (const text of [' ', 'a'.repeat(20001), undefined, null]) {
      assert.throws(() => modelPayload(config, { ...request, text: text as string }))
    }
    assert.throws(() => modelPayload(config, { ...request, question: '  ' }))
  }
})

test('revisions isolate history in both directions even after returning to the same source', () => {
  const doc = { action: 'document' as const, path: 'secret.md', text: 'private' }
  const thread = new ChatThread(doc)
  const reply = (prompt: string) => thread.turns.push({ version: thread.version, scope: thread.source.action, model: 'sample', prompt, output: 'answer' })
  thread.draft = 'follow up'
  reply('old')
  thread.revise({ ...doc, text: 'edited' })
  assert.deepEqual(thread.context().history, [])
  reply('new')
  assert.equal(thread.context().history.length, 2)
  thread.revise({ action: 'none', path: doc.path, text: '' })
  assert.deepEqual(thread.context().history, [])
  reply('general')
  assert.equal(thread.context().history[0].content, 'general')
  thread.revise(doc)
  assert.deepEqual(thread.context().history, [])
  assert.equal(thread.turns.length, 3)
  assert.equal(thread.draft, 'follow up')
})
