const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const cline = require('../cline')
test('Cline 4 pairs task files by project and excludes tool calls and reasoning', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-cline-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const prefix = path.join(root, 'task', 'task')
  await fs.mkdir(path.dirname(prefix))
  await fs.writeFile(
    prefix + '.json',
    JSON.stringify({ session_id: 'task', workspace_root: root }),
  )
  const file = prefix + '.messages.json'
  await fs.writeFile(
    file,
    JSON.stringify({
      sessionId: 'task',
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'goal<environment_details>omit</environment_details>',
            },
          ],
        },
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'omit' },
            { type: 'text', text: 'answer' },
          ],
        },
        { role: 'user', content: [{ type: 'tool_result', text: 'omit' }] },
      ],
    }),
  )
  assert.equal((await cline.sessions(root, root))[0].file, file)
  assert.equal((await cline.sessions(root + '2', root)).length, 0)
  assert.deepEqual(
    (await cline.read(file)).messages.map((m) => m.text),
    ['goal', 'answer'],
  )
  await fs.writeFile(file, JSON.stringify({ sessionId: 'wrong', messages: [] }))
  await assert.rejects(cline.read(file), /do not match/)
})
test('Cline aborts if active document differs from the approved snapshot', async () => {
  const calls = []
  const editor = {}
  const v = {
    commands: { executeCommand: async (id) => calls.push(id) },
    Uri: { file: (f) => f },
    workspace: { openTextDocument: async () => ({ getText: () => 'changed' }) },
    window: { activeTextEditor: editor, showTextDocument: async () => editor },
  }
  await assert.rejects(cline.attach(v, 'file', 'reviewed'), /changed/)
  assert.deepEqual(calls, ['claude-dev.SidebarProvider.focus'])
})
