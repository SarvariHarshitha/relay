const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const b = require('../bridge')
const lines = (...a) => a.map((x) => JSON.stringify(x)).join('\n')
const user = (cwd) => ({
  type: 'user',
  cwd,
  message: { role: 'user', content: 'Implement the form' },
})
async function tmp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return root
}
test('Claude ignores sidechains, tool data, thinking, malformed lines and meta messages', () => {
  const raw =
    lines(
      user('/a'),
      { ...user('/a'), isSidechain: true },
      { ...user('/a'), isMeta: true },
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', text: 'private' },
            { type: 'tool_result', text: 'private' },
            { type: 'text', text: 'Ready' },
          ],
        },
      },
    ) + '\n{"incomplete"'
  assert.deepEqual(
    b.parse(raw, 'Claude Code').messages.map((m) => m.text),
    ['Implement the form', 'Ready'],
  )
})
test('Codex extracts conversational response items once and omits developer messages', () => {
  const row = (role, text) => ({
    type: 'response_item',
    payload: { type: 'message', role, content: [{ type: 'input_text', text }] },
  })
  const r = b.parse(
    lines(
      { type: 'session_meta', payload: { cwd: '/a' } },
      row('developer', 'private'),
      row('user', '<environment_context>private</environment_context>build'),
      {
        type: 'event_msg',
        payload: { type: 'user_message', message: 'build' },
      },
      row('assistant', 'done'),
    ),
    'Codex',
  )
  assert.equal(r.cwd, '/a')
  assert.deepEqual(
    r.messages.map((m) => m.text),
    ['build', 'done'],
  )
})
test('folder filter and bounded session reads', async (t) => {
  const root = await tmp(t)
  await fs.writeFile(path.join(root, 'other.jsonl'), lines(user(root + '2')))
  await fs.writeFile(
    path.join(root, 'match.jsonl'),
    lines(user(root), { padding: 'x'.repeat(5000000) }, user(root)),
  )
  const f = await b.sessions('Claude Code', root, root)
  assert.equal(f.length, 1)
  const r = await b.read(f[0].file, 'Claude Code')
  assert.equal(r.partial, true)
  assert.equal(r.messages.length, 2)
})
test('long handoffs keep initial goal and newest turn, filter common keys', () => {
  const messages = [
    'first goal',
    ...Array(70).fill('x'.repeat(3000)),
    'last request password=veryprivate sk-123456789abcdefghij',
  ].map((text) => ({ role: 'user', text }))
  const text = b.format('Claude Code', 'Codex', { messages }, ['a.js'])
  assert(text.length < 30000)
  for (const s of ['first goal', 'last request', 'a.js'])
    assert(text.includes(s))
  assert(!text.includes('veryprivate') && !text.includes('sk-'))
  assert.throws(() => b.format('a', 'b', { messages: [] }))
})
test('approved snapshots stay independent, MCP sees only the latest', async (t) => {
  const dir = b.folder(await tmp(t), '/a')
  const f = await b.save(dir, 'one')
  await b.save(dir, 'two')
  assert.equal(await fs.readFile(f, 'utf8'), 'one')
  assert.equal(await fs.readFile(path.join(dir, 'latest.md'), 'utf8'), 'two')
  assert.equal((await fs.stat(f)).mode & 0o777, 0o600)
})
test('MCP exposes only the read tool with folder-scoped context', async (t) => {
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
  const {
    StdioClientTransport,
  } = require('@modelcontextprotocol/sdk/client/stdio.js')
  const dir = await tmp(t)
  const client = new Client({ name: 'relay-test', version: '1' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.resolve('mcp.cjs'), path.join(dir, 'latest.md')],
    }),
  )
  t.after(() => client.close())
  assert.deepEqual(
    (await client.listTools()).tools.map((x) => x.name),
    ['relay_get_context'],
  )
  const get = () =>
    client.callTool({ name: 'relay_get_context', arguments: {} })
  assert((await get()).isError)
  await b.save(dir, 'approved handoff')
  assert.equal((await get()).content[0].text, 'approved handoff')
})
