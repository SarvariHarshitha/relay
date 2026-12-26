const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os'),
  path = require('node:path'),
  Module = require('node:module')
for (const proactive of [false, true])
  test(
    proactive
      ? 'switches at a custom threshold via priority before a limit'
      : 'opt-in auto-attach runs once, defers while unfocused and never submits',
    async (t) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-test-'))
      t.after(() => fs.rm(root, { recursive: true, force: true }))
      const file = path.join(root, 'test.jsonl')
      const user = {
        type: 'user',
        cwd: root,
        message: { role: 'user', content: 'Fix the form' },
      }
      await fs.writeFile(file, JSON.stringify(user) + '\n')
      const commands = {},
        calls = [],
        errors = []
      const config = { claudeProjects: root, includeFiles: false }
      let tick
      const v = {
        StatusBarAlignment: { Right: 1 },
        ProgressLocation: { Window: 1 },
        Uri: { file: (fsPath) => ({ fsPath }) },
        workspace: {
          isTrusted: true,
          workspaceFolders: [{ name: 'example', uri: { fsPath: root } }],
          getConfiguration: () => ({ get: (k) => config[k] }),
        },
        extensions: { getExtension: () => ({ activate: async () => {} }) },
        window: {
          state: { focused: false },
          createStatusBarItem: () => ({ show() {} }),
          withProgress: (_, fn) => fn(),
          showQuickPick: async (items) =>
            (proactive && items.find((i) => i.priority)) ||
            items.find((i) => i.label === 'Claude Code') ||
            items.find((i) => i.key === 'codex') ||
            items[0],
          showInformationMessage: async (_, opts) =>
            opts?.modal ? 'Auto-attach once' : undefined,
          showErrorMessage: (e) => errors.push(e),
        },
        commands: {
          registerCommand: (id, cb) => (commands[id] = cb),
          executeCommand: async (...args) => calls.push(args),
        },
      }
      const record = async (key, value) =>
        fs.writeFile(
          path.join(root, key + '-usage.json'),
          JSON.stringify({
            time: Date.now(),
            rate_limits: { primary: { used_percent: value } },
          }),
        )
      if (proactive) {
        await record('claude', 81)
        await record('cline', 50)
      }
      const orig = Module._load
      try {
        Module._load = function (id, ...args) {
          return id === 'vscode' ? v : orig.call(this, id, ...args)
        }
        delete require.cache[require.resolve('../extension')]
        require('../extension').activate({
          globalState: {
            get: () => ({
              order: ['cline', 'codex', 'claude'],
              thresholds: { claude: 82 },
            }),
          },
          globalStorageUri: { fsPath: root },
          subscriptions: [],
        })
      } finally {
        Module._load = orig
      }
      const interval = global.setInterval
      try {
        global.setInterval = (fn) => {
          tick = fn
        }
        await commands['relay.watch']()
      } finally {
        global.setInterval = interval
      }
      assert.deepEqual(errors, [])
      assert.equal(typeof tick, 'function')
      if (proactive) {
        v.window.state.focused = true
        await tick()
        assert.equal(calls.length, 0)
        await record('claude', 82)
        await record('cline', 95)
        v.window.state.focused = false
      }
      await fs.appendFile(
        file,
        JSON.stringify({
          ...user,
          message: { role: 'user', content: 'latest change' },
        }) +
          '\n' +
          (proactive
            ? ''
            : JSON.stringify({
                type: 'system',
                subtype: 'api_error',
                error: { status: 429 },
              })) +
          '\n',
      )
      await tick()
      assert.equal(calls.length, 0)
      v.window.state.focused = true
      await tick()
      await tick()
      assert.deepEqual(errors, [])
      assert.deepEqual(
        calls.map((c) => c[0]),
        ['chatgpt.openSidebar', 'chatgpt.newChat', 'chatgpt.addFileToThread'],
      )
      assert.match(
        await fs.readFile(calls[2][1].fsPath, 'utf8'),
        /latest change/,
      )
    },
  )
