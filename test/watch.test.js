const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { signal, follow } = require('../watch')
const memory = require('../memory')
const bridge = require('../bridge')
const line = (row) => JSON.stringify(row) + '\n'
const quota = (p) => ({
  type: 'event_msg',
  payload: {
    type: 'token_count',
    rate_limits: { primary: { used_percent: p } },
  },
})
const claudeError = {
  type: 'assistant',
  isApiErrorMessage: true,
  error: 'rate_limit',
  message: {
    role: 'assistant',
    content: [{ type: 'text', text: "You've hit your limit" }],
  },
}
async function tmp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}
test('limit detection ignores conversational mentions and expired windows', () => {
  assert(!signal(quota(99), 'Codex'))
  assert(signal(quota(100), 'Codex'))
  const stale = quota(100)
  stale.payload.rate_limits.primary.resets_at = 123
  assert(!signal(stale, 'Codex'))
  assert(
    !signal({ type: 'assistant', message: claudeError.message }, 'Claude Code'),
  )
  assert(
    !signal(
      {
        type: 'event_msg',
        payload: { type: 'user_message', message: 'rate limit' },
      },
      'Codex',
    ),
  )
  assert(signal(claudeError, 'Claude Code'))
  assert(
    signal(
      { type: 'system', subtype: 'api_error', error: { status: 429 } },
      'Claude Code',
    ),
  )
  assert(
    !signal(
      { type: 'system', subtype: 'api_error', error: { status: 503 } },
      'Claude Code',
    ),
  )
  assert(signal({ status: 'failed', error: { code: 429 } }, 'Cline'))
  assert(!signal({ role: 'user', content: 'quota exceeded' }, 'Cline'))
})
test('Codex follows new records once, including split writes, and refuses another folder', async (t) => {
  const root = await tmp(t),
    file = path.join(root, 'log.jsonl')
  await fs.writeFile(
    file,
    line({ type: 'session_meta', payload: { cwd: root } }) + line(quota(100)),
  )
  await assert.rejects(follow(file, 'Codex', root + 'other'), /matches/)
  const reader = await follow(file, 'Codex', root)
  assert(!(await reader.poll()))
  const limit = line(quota(100))
  await fs.appendFile(
    file,
    line({
      type: 'response_item',
      payload: { role: 'user', type: 'message', content: 'latest' },
    }) + limit.slice(0, 10),
  )
  assert(!(await reader.poll()))
  assert.equal(reader.current.messages.at(-1).text, 'latest')
  await fs.appendFile(file, limit.slice(10))
  assert(await reader.poll())
  assert(!(await reader.poll()))
  await fs.writeFile(file, '')
  await assert.rejects(reader.poll())
})
test('Cline observes paired metadata changes without copying error messages', async (t) => {
  const root = await tmp(t),
    file = path.join(root, 'a.messages.json'),
    meta = path.join(root, 'a.json')
  const m = { session_id: 'a', cwd: root, status: 'running' }
  await fs.writeFile(meta, JSON.stringify(m))
  await fs.writeFile(
    file,
    JSON.stringify({
      sessionId: 'a',
      messages: [{ role: 'user', content: 'goal' }],
    }),
  )
  const reader = await follow(file, 'Cline', root)
  await fs.writeFile(
    meta,
    JSON.stringify({ ...m, status: 'failed', error: { status: 429 } }),
  )
  await fs.utimes(meta, new Date(), new Date(Date.now() + 2000))
  assert(await reader.poll())
  assert.equal(reader.current.messages.length, 1)
  assert(!(await reader.poll()))
})
test('local history links only selected snapshots and automatic switches leave MCP unchanged', async (t) => {
  const root = await tmp(t),
    dir = bridge.folder(root, 'project')
  await memory.store(dir, 'unrelated', 'Cline', 'Codex')
  const a = await memory.store(dir, 'goal', 'Claude Code', 'Codex')
  let entries = await memory.history(dir)
  const parent = entries.find((e) => e.file === a)
  const b = await memory.store(
    dir,
    await memory.withMemory('progress', entries, parent),
    'Codex',
    'Cline',
    parent,
    true,
  )
  entries = await memory.history(dir)
  const prompt = await memory.withMemory(
    'next',
    entries,
    entries.find((e) => e.file === b),
  )
  assert(!prompt.includes('unrelated'))
  assert.equal(prompt.match(/goal/g).length, 1)
  assert(prompt.includes('progress'))
  assert.equal(await fs.readFile(path.join(dir, 'latest.md'), 'utf8'), 'goal')
  assert.deepEqual(await memory.history(bridge.folder(root, 'another')), [])
})
test('compression retains labelled decisions outside the recent window', () => {
  const messages = [
    'goal',
    'Decision: use SQLite',
    'Blocker: password=privatevalue',
    ...Array(70).fill('working'),
    'latest',
  ].map((text) => ({ role: 'user', text }))
  const draft = bridge.format('Codex', 'Claude Code', { messages })
  assert.match(draft, /Decision: use SQLite/)
  assert(!draft.includes('privatevalue'))
  assert.match(draft, /latest/)
})
