const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os'),
  path = require('node:path')
const { spawnSync } = require('node:child_process')
const usage = require('../usage')
const watch = require('../watch')
const dashboard = require('../dashboard')
const tmp = async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-v4-'))
  t.after(() => fs.rm(root, { force: true, recursive: true }))
  return root
}
function quota(used) {
  return (
    JSON.stringify({
      type: 'event_msg',
      payload: {
        type: 'token_count',
        rate_limits: {
          primary: {
            window_minutes: 300,
            used_percent: used,
            resets_at: Math.floor(Date.now() / 1000) + 3600,
          },
          secondary: { window_minutes: 10080, used_percent: 25 },
        },
      },
    }) + '\n'
  )
}
test('independent reset timers expire without pretending usage is zero', () => {
  const r = {
    time: 1000,
    windows: usage.windows({
      primary: { used_percent: 94, resets_at: 2 },
      secondary: { used_percent: 40, resets_at: 4 },
    }),
  }
  assert.equal(usage.crossed(r, 94, 1999), 94)
  assert.equal(usage.peak(r, 2000), 40)
  assert.equal(usage.peak(r, 4000), undefined)
  assert.equal(
    usage.peak({ time: 1, windows: [{ used: 94 }] }, 900001),
    undefined,
  )
  assert.deepEqual(
    usage.windows({
      primary: { used_percent: '91' },
      secondary: { used_percent: 120 },
    }),
    [],
  )
})
test('priorities skip the source, uninstalled and at-threshold providers', () => {
  const p = usage.prefs({
    order: ['cline', 'codex', 'codex', 'bad'],
    thresholds: { codex: 85, claude: 194 },
  })
  assert.deepEqual(p.order, ['cline', 'codex', 'claude'])
  assert.equal(p.thresholds.claude, 90)
  const readings = { codex: { time: Date.now(), windows: [{ used: 85 }] } }
  assert.deepEqual(
    usage.candidates(p.order, usage.keys, 'claude', readings, p.thresholds),
    ['cline'],
  )
  assert.deepEqual(
    usage.candidates(
      p.order,
      ['codex', 'claude'],
      'claude',
      readings,
      p.thresholds,
    ),
    [],
  )
})
test('selected Codex log updates early without a 429 or hitting 100%', async (t) => {
  const cwd = await tmp(t),
    file = path.join(cwd, 'log.jsonl')
  await fs.writeFile(
    file,
    JSON.stringify({ type: 'session_meta', payload: { cwd } }) +
      '\n' +
      quota(89),
  )
  const reader = await watch.follow(file, 'Codex', cwd)
  assert.equal(usage.crossed(reader.reading, 90), undefined)
  await fs.appendFile(file, quota(91))
  assert.equal(await reader.poll(), undefined)
  assert.equal(usage.crossed(reader.reading, 90), 91)
  assert.deepEqual(
    (await usage.codex(cwd)).windows.map((w) => w.label),
    ['5 hours', '7 days'],
  )
})
test('optional Claude adapter persists only numeric quota readings and updates an idle session', async (t) => {
  const cwd = await tmp(t),
    file = path.join(cwd, 'claude.jsonl')
  await fs.writeFile(
    file,
    JSON.stringify({
      cwd,
      type: 'user',
      message: { role: 'user', content: 'test' },
    }) + '\n',
  )
  const reader = await watch.follow(file, 'Claude Code', cwd, { storage: cwd })
  const dest = path.join(cwd, 'claude-usage.json')
  const result = spawnSync(process.execPath, ['statusline.js', dest], {
    input: JSON.stringify({
      session_id: 'private',
      rate_limits: {
        five_hour: { used_percentage: 92, secret: 'private' },
        seven_day: { used_percentage: 13 },
      },
    }),
  })
  assert.equal(result.status, 0)
  assert(!(await fs.readFile(dest, 'utf8')).includes('private'))
  await reader.poll()
  assert.equal(usage.peak(reader.reading), 92)
})
test('dashboard controls persist validated priority and threshold changes', async () => {
  let callback, dispose, settings
  const panel = {
    visible: true,
    webview: {
      onDidReceiveMessage(fn) {
        callback = fn
      },
      postMessage: async () => {},
    },
    onDidChangeViewState() {},
    onDidDispose(fn) {
      dispose = fn
    },
  }
  const v = {
    window: { createWebviewPanel: () => panel },
    ViewColumn: { Active: 1 },
  }
  const ctx = {
    globalState: {
      update: async (k, p) => {
        settings = p
      },
    },
    subscriptions: [],
  }
  dashboard.open(v, ctx, {
    prefs: () => usage.prefs(settings),
    snapshot: async () => ({}),
    installed: () => [],
    active: () => null,
  })
  try {
    callback({ type: 'move', key: 'codex', dir: -1 })
    callback({ type: 'threshold', key: 'codex', value: 84 })
    callback({ type: 'threshold', key: 'codex', value: -10 })
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(settings.order[0], 'codex')
    assert.equal(settings.thresholds.codex, 84)
  } finally {
    dispose()
  }
})
