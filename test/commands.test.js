const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const Module = require('node:module')
test('both provider routes use reviewed text and cancel sends nothing', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const commands = {},
    calls = []
  let choice = 'New chat'
  const v = {
    StatusBarAlignment: { Right: 1 },
    ProgressLocation: { Window: 1 },
    Uri: { file: (fsPath) => ({ fsPath }) },
    workspace: {
      isTrusted: true,
      workspaceFolders: [{ uri: { fsPath: root } }],
      getConfiguration: () => ({ get: () => root }),
      openTextDocument: async (d) => ({ getText: () => d.content + ' edited' }),
    },
    extensions: { getExtension: () => ({ activate: async () => {} }) },
    env: { clipboard: { readText: async () => 'sample chat' } },
    window: {
      createStatusBarItem: () => ({ show() {} }),
      withProgress: (_, fn) => fn(),
      showQuickPick: async (items) =>
        items.find((x) => x.paste) || items.find((x) => x.label === 'Cline'),
      showTextDocument: async () => {},
      showInformationMessage: async () => choice,
      showErrorMessage: assert.fail,
    },
    commands: {
      registerCommand: (id, cb) => (commands[id] = cb),
      executeCommand: async (...args) => calls.push(args),
    },
  }
  const orig = Module._load
  try {
    Module._load = function (id, ...args) {
      return id === 'vscode' ? v : orig.call(this, id, ...args)
    }
    require('../extension').activate({
      globalStorageUri: { fsPath: root },
      subscriptions: [],
    })
  } finally {
    Module._load = orig
  }
  for (const [target, expected] of [
    [
      'codex',
      ['chatgpt.openSidebar', 'chatgpt.newChat', 'chatgpt.addFileToThread'],
    ],
    [
      'claude',
      [
        'claude-vscode.sidebar.open',
        'claude-vscode.newConversation',
        'claude-vscode.addToChat',
      ],
    ],
  ]) {
    calls.length = 0
    await commands['relay.' + target]()
    assert.deepEqual(
      calls.map((c) => c[0]),
      expected,
    )
    assert.match(
      await fs.readFile(calls[2][1].fsPath, 'utf8'),
      /sample chat\n edited/,
    )
  }
  calls.length = 0
  choice = 'Cancel'
  await commands['relay.codex']()
  assert.equal(calls.length, 0)
})
