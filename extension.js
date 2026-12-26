const v = require('vscode')
const fs = require('node:fs/promises')
const path = require('node:path')
const bridge = require('./bridge')
const cline = require('./cline')
const watch = require('./watch')
const usage = require('./usage')
const dashboard = require('./dashboard')
const memory = require('./memory')
const ui = v.window
const run = (...args) => v.commands.executeCommand(...args)
const providers = {
  cline: { name: 'Cline', id: 'saoudrizwan.claude-dev' },
  codex: {
    name: 'Codex',
    id: 'openai.chatgpt',
    open: 'chatgpt.openSidebar',
    start: 'chatgpt.newChat',
    attach: 'chatgpt.addFileToThread',
  },
  claude: {
    name: 'Claude Code',
    id: 'anthropic.claude-code',
    open: 'claude-vscode.sidebar.open',
    start: 'claude-vscode.newConversation',
    attach: 'claude-vscode.addToChat',
  },
}
async function changes(root) {
  if (!v.workspace.getConfiguration('relay').get('includeFiles', true))
    return []
  try {
    const git = await v.extensions.getExtension('vscode.git')?.activate()
    const repo = git?.getAPI(1).getRepository(v.Uri.file(root))
    if (!repo) return []
    await repo.status()
    const s = repo.state
    return [
      ...new Set(
        [
          ...s.indexChanges,
          ...s.workingTreeChanges,
          ...s.mergeChanges,
          ...(s.untrackedChanges || []),
        ]
          .map((c) => path.relative(root, c.uri.fsPath))
          .filter((p) => !p.startsWith('..' + path.sep) && !path.isAbsolute(p)),
      ),
    ]
  } catch {
    return []
  }
}
async function choose(source, root, watching = false) {
  const dir = v.workspace
    .getConfiguration('relay')
    .get(
      source === 'Cline'
        ? 'clineSessions'
        : source === 'Codex'
          ? 'codexSessions'
          : 'claudeProjects',
    )
  let found = []
  try {
    found = await ui.withProgress(
      {
        location: v.ProgressLocation.Window,
        title: 'Relay · Looking for ' + source + ' sessions',
      },
      () =>
        source === 'Cline'
          ? cline.sessions(root, dir)
          : bridge.sessions(source, root, dir),
    )
  } catch (e) {
    ui.showWarningMessage('Relay could not scan sessions. ' + e.message)
  }
  if (watching && !found.length) {
    ui.showInformationMessage(
      'Relay needs a local ' +
        source +
        ' session in this folder. Start a chat here and try again.',
    )
    return
  }
  const item = await ui.showQuickPick(
    [
      ...found.map((f) => ({
        ...f,
        description: new Date(f.time).toLocaleString(),
        detail: path.basename(f.file),
      })),
      ...(watching
        ? []
        : [
            {
              label: '$(clippy) Use conversation text from clipboard',
              paste: true,
            },
            {
              label:
                source === 'Cline'
                  ? '$(file) Choose a Cline .messages.json file'
                  : '$(file) Choose a ' + source + ' transcript (.jsonl)',
              browse: true,
            },
          ]),
    ],
    {
      title: 'Relay · From ' + source + ' · ' + path.basename(root),
      placeHolder: found.length
        ? 'Choose a session, newest first'
        : 'No matching local history. Copy chat text or choose a transcript.',
    },
  )
  if (!item) return
  if (watching) return item.file
  if (item.paste) {
    const text = (await v.env.clipboard.readText()).trim()
    return {
      messages: text
        ? [
            {
              role: 'user',
              text: 'Copied conversation (mixed speakers)\n' + text,
            },
          ]
        : [],
    }
  }
  let file = item.file
  if (item.browse) {
    const files = await ui.showOpenDialog({
      canSelectMany: false,
      filters: { Transcript: source === 'Cline' ? ['json'] : ['jsonl'] },
    })
    if (!files) return
    file = files[0].fsPath
  }
  const session =
    source === 'Cline'
      ? await cline.read(file)
      : await bridge.read(file, source)
  if (!session.cwd || path.resolve(session.cwd) !== path.resolve(root)) {
    if (
      !(await ui.showWarningMessage(
        'This transcript may belong to another project.',
        {
          modal: true,
          detail: String(session.cwd || 'Unknown working directory'),
        },
        'Review anyway',
      ))
    )
      return
  }
  return session
}

async function pickMemory(dir, source) {
  const entries = await memory.history(dir)
  const matches = entries.filter((e) => e.target === source)
  if (!matches.length) return { entries }
  const pick = await ui.showQuickPick(
    [
      { label: 'Use only this session' },
      ...matches.map((e) => ({
        label: e.source + ' → ' + e.target,
        description: new Date(e.time).toLocaleString(),
        detail: e.name,
        parent: e,
      })),
    ],
    {
      title: 'Relay · Include earlier work?',
      placeHolder: 'Choose a previous handoff only if it belongs to this task',
    },
  )
  if (pick) return { entries, parent: pick.parent }
}
async function handle(ctx, action, monitor) {
  if (!v.workspace.isTrusted) throw Error('Open a trusted project first.')
  const folders = v.workspace.workspaceFolders
  if (!folders?.length) throw Error('Open a project folder before using Relay.')
  const project =
    folders.length === 1 ? folders[0] : await ui.showWorkspaceFolderPick()
  if (!project) return
  const root = project.uri.fsPath
  const dir = bridge.folder(ctx.globalStorageUri.fsPath, root)
  if (action === 'history') {
    const entries = await memory.history(dir)
    if (!entries.length) {
      ui.showInformationMessage('No saved handoffs for this project yet.')
      return
    }
    const pick = await ui.showQuickPick(
      entries.map((e) => ({
        label: e.source ? e.source + ' → ' + e.target : 'Saved handoff',
        description: new Date(e.time).toLocaleString(),
        detail:
          (e.auto ? 'Automatic · ' : '') +
          (e.parent ? 'Linked · ' : '') +
          e.name,
        file: e.file,
      })),
      { title: 'Relay · ' + project.name + ' · Handoff history' },
    )
    if (pick) await ui.showTextDocument(v.Uri.file(pick.file))
    return
  }
  if (action === 'watch') {
    const settings = monitor.controller.prefs()
    const from = await ui.showQuickPick(
      Object.values(providers).map((p) => ({ label: p.name })),
      { title: 'Relay · Which assistant should Relay watch?' },
    )
    if (!from) return
    const source = from.label
    const file = await choose(source, root, true)
    if (!file) return
    const key = usage.keys.find((k) => usage.names[k] === source)
    const threshold = settings.thresholds[key]
    const available = monitor.controller.installed()
    const installed = settings.order.filter(
      (k) => k !== key && available.includes(k),
    )
    if (!installed.length)
      throw Error('Install another supported assistant to use failover.')
    const readings = await monitor.controller.snapshot()
    const eligible = usage.candidates(
      settings.order,
      available,
      key,
      readings,
      settings.thresholds,
    )
    const label = (k) => {
      const p = usage.peak(readings[k])
      return p === undefined ? 'Usage unknown' : p + '% used'
    }
    const choices = installed.map((k) => ({
      label: providers[k].name,
      key: k,
      description:
        label(k) + (eligible.includes(k) ? '' : ' · above switch point'),
    }))
    choices.unshift({
      label: 'Use provider priority',
      priority: true,
      description: eligible.length
        ? 'Next choice · ' + providers[eligible[0]].name
        : 'No fallback below its switch point',
      detail: installed.map((k) => providers[k].name).join(' → '),
    })
    const to = await ui.showQuickPick(choices, {
      title:
        'Relay · Switch from ' +
        source +
        ' at ' +
        threshold +
        '% or on a limit error',
    })
    if (!to) return
    const order = to.priority ? installed : [to.key]
    const destination = to.priority
      ? eligible[0]
      : eligible.find((k) => k === to.key)
    if (!destination)
      throw Error(
        'No eligible fallback. Check the dashboard or use a manual handoff.',
      )
    const route = order.map((k) => providers[k].name).join(' → ')
    const canAuto = order.some((k) => k !== 'cline')
    const link = await pickMemory(dir, source)
    if (!link) return
    const option = await ui.showInformationMessage(
      'Watch ' +
        source +
        ' at ' +
        threshold +
        '% → ' +
        route +
        ' in ' +
        project.name +
        '?',
      {
        modal: true,
        detail:
          'At the switch point or on a recorded limit error, Relay picks the first eligible destination in this order. Unknown readings remain eligible. An existing high reading can trigger immediately. Cline destinations require review. ' +
          (!canAuto
            ? 'Review the handoff before attaching.'
            : 'Auto-attach saves and shares the handoff with the destination extension without review, including linked history and enabled Git paths. Secrets may be present. No prompt is submitted.'),
      },
      'Review first',
      ...(canAuto ? ['Auto-attach once'] : []),
    )
    if (!['Review first', 'Auto-attach once'].includes(option)) return
    const reader = await watch.follow(file, source, root, {
      storage: ctx.globalStorageUri.fsPath,
    })
    monitor.start({
      reader,
      action: destination,
      key,
      order,
      settings,
      threshold,
      source,
      root,
      dir,
      link,
      auto: option === 'Auto-attach once',
    })
    return
  }
  if (action === 'clear') {
    if (
      await ui.showWarningMessage(
        'Delete all Relay handoff files for ' +
          project.name +
          '? Existing attachments may stop working.',
        { modal: true },
        'Delete files',
      )
    ) {
      if (monitor.root === root) monitor.stop()
      await fs.rm(dir, { recursive: true, force: true })
      ui.showInformationMessage('Relay handoffs cleared.')
    }
    return
  }
  if (action === 'mcp') {
    const args = [ctx.asAbsolutePath('mcp.cjs'), path.join(dir, 'latest.md')]
    const config = { mcpServers: { relay: { command: 'node', args } } }
    const text = [
      '# Relay · Optional MCP setup',
      'Only configure this for ' +
        project.name +
        '. Any client using this configuration can read the latest approved handoff for this folder. Requires Node.js 20+. Refresh paths after updating Relay.',
      '## Claude Code · project .mcp.json',
      '~~~json',
      JSON.stringify(config, null, 2),
      '~~~',
      '## Codex · trusted project .codex/config.toml',
      '~~~toml',
      '[mcp_servers.relay]',
      'command = "node"',
      'args = ' + JSON.stringify(args),
      '~~~',
    ].join('\n\n')
    return ui.showTextDocument(
      await v.workspace.openTextDocument({
        language: 'markdown',
        content: text,
      }),
    )
  }
  if (action === 'switch') {
    const picked = await ui.showQuickPick(
      [
        ...Object.entries(providers).map(([key, p]) => ({
          key,
          label: 'Continue in ' + p.name,
        })),
        { key: 'dashboard', label: '$(graph) Usage dashboard' },
        { key: 'watch', label: '$(pulse) Watch session for failover' },
        { key: 'history', label: '$(history) Handoff history' },
      ],
      { title: 'Relay · Switch assistant' },
    )
    if (!picked) return
    if (picked.key === 'dashboard') return monitor.dashboard()
    if (picked.key === 'watch' && monitor.root) {
      ui.showInformationMessage(
        'A session is already being watched. Click the Relay status bar to manage it.',
      )
      return
    }
    if (picked.key === 'watch' || picked.key === 'history')
      return handle(ctx, picked.key, monitor)
    action = picked.key
  }
  const target = providers[action]
  const ext = v.extensions.getExtension(target.id)
  if (!ext) {
    if (
      await ui.showInformationMessage(
        'Enable or install ' + target.name + ' to continue.',
        'View extension',
      )
    )
      await run('extension.open', target.id)
    return
  }
  const pickedSource = await ui.showQuickPick(
    Object.values(providers)
      .filter((p) => p !== target)
      .map((p) => ({ label: p.name })),
    {
      title: 'Relay · Continue in ' + target.name,
      placeHolder: 'Which assistant are you switching from?',
    },
  )
  if (!pickedSource) return
  const source = pickedSource.label
  const session = await choose(source, root)
  if (!session) return
  const link = await pickMemory(dir, source)
  if (link) await deliver({ action, source, root, dir, link }, session)
}
async function deliver(
  { action, source, root, dir, link, auto = false },
  session,
) {
  const target = providers[action]
  const ext = v.extensions.getExtension(target.id)
  if (!ext) throw Error('Enable ' + target.name + ' first.')
  const body = await memory.withMemory(
    bridge.format(source, target.name, session, await changes(root)),
    link.entries,
    link.parent,
  )
  let choice = 'New chat',
    content = body
  if (!auto) {
    const doc = await v.workspace.openTextDocument({
      content: body,
      language: 'markdown',
    })
    await ui.showTextDocument(doc, { preview: false })
    choice = await ui.showInformationMessage(
      'Review and edit this draft. Relay will save it locally and attach it to ' +
        target.name +
        '. Check for secrets first.',
      ...(action === 'cline'
        ? ['Add to Cline input']
        : ['New chat', 'Current chat']),
      'Cancel',
    )
    if (
      !['New chat', 'Current chat', 'Add to Cline input'].includes(choice) ||
      doc.isClosed
    )
      return
    content = doc.getText()
  }
  if (!content.trim()) return
  const file = await memory.store(
    dir,
    content,
    source,
    target.name,
    content === body ? link.parent : undefined,
    auto,
  )
  try {
    await ext.activate()
    if (action === 'cline') await cline.attach(v, file, content)
    else {
      await run(target.open)
      if (choice === 'New chat') await run(target.start)
      await run(target.attach, v.Uri.file(file))
    }
  } catch (e) {
    ui.showWarningMessage('Relay could not attach the file. ' + e.message)
  }
  void ui
    .showInformationMessage(
      'Check the ' +
        target.name +
        ' composer for ' +
        (action === 'cline'
          ? 'the selected handoff text'
          : path.basename(file)) +
        '. Send “Continue from the Relay handoff.”',
      'Copy prompt',
      'Copy full handoff',
      'Show file',
    )
    .then(async (fallback) => {
      if (fallback === 'Copy prompt')
        await v.env.clipboard.writeText('Continue from the Relay handoff.')
      if (fallback === 'Copy full handoff')
        await v.env.clipboard.writeText(content)
      if (fallback === 'Show file') await ui.showTextDocument(v.Uri.file(file))
    })
}
exports.activate = (ctx) => {
  const bar = ui.createStatusBarItem(v.StatusBarAlignment.Right, 80)
  bar.text = '$(arrow-swap) Relay'
  bar.command = 'relay.switch'
  bar.tooltip = 'Switch assistant, watch for limits or open handoff history'
  bar.show()
  ctx.subscriptions.push(bar)

  let busy = false,
    active,
    timer,
    polling = false
  let panel
  const controller = {
    prefs: () => usage.prefs(ctx.globalState?.get('usagePreferences')),
    installed: () =>
      usage.keys.filter((k) => v.extensions.getExtension(providers[k].id)),
    snapshot: async () => {
      const data = await usage.snapshot(
        ctx.globalStorageUri.fsPath,
        v.workspace.getConfiguration('relay').get('codexSessions'),
      )
      if (
        active?.reader.reading &&
        (!data[active.key] ||
          active.reader.reading.time >= data[active.key].time)
      )
        data[active.key] = active.reader.reading
      return data
    },
    active: () =>
      active
        ? {
            route:
              active.source +
              ' → ' +
              active.order.map((k) => providers[k].name).join(' → '),
            detail:
              (active.auto ? 'Auto-attach once' : 'Review first') +
              ' · ' +
              active.threshold +
              '% · ' +
              path.basename(active.root),
          }
        : null,
  }
  const monitor = {
    controller,
    dashboard() {
      if (panel) return panel.reveal()
      panel = dashboard.open(v, ctx, controller)
      panel.onDidDispose(() => {
        panel = undefined
      })
    },
    get root() {
      return active?.root
    },
    stop() {
      clearInterval(timer)
      active = undefined
      bar.text = '$(arrow-swap) Relay'
      bar.command = 'relay.switch'
      bar.tooltip =
        'Switch assistant · Run Relay: Watch Session for Failover to monitor limits'
    },
    start(state) {
      monitor.stop()
      active = state
      bar.command = 'relay.monitor'
      refresh()
      timer = setInterval(tick, 4000)
    },
  }
  function refresh() {
    bar.text =
      '$(pulse) Relay · ' +
      active.source +
      (usage.peak(active.reader.reading) === undefined
        ? ''
        : ' ' + usage.peak(active.reader.reading) + '%') +
      ' → ' +
      providers[active.action].name
    bar.tooltip =
      (active.auto ? 'Auto-attach once' : 'Review first') +
      ' · ' +
      active.reader.current.messages.length +
      ' messages · Switch at ' +
      active.threshold +
      '% · Click to manage'
  }
  async function tick() {
    if (!active || polling || busy) return
    const state = active
    polling = true
    try {
      if (
        !v.workspace.isTrusted ||
        !v.workspace.workspaceFolders?.some((f) => f.uri.fsPath === state.root)
      ) {
        monitor.stop()
        return
      }
      state.reason = (await state.reader.poll()) || state.reason
      const high = usage.crossed(state.reader.reading, state.threshold)
      if (active !== state) return
      state.errors = 0
      refresh()
      if ((!state.reason && high === undefined) || busy) return
      if (ui.state?.focused === false) {
        bar.text = '$(bell) Relay · Switch pending'
        return
      }
      const data = await controller.snapshot()
      if (active !== state || busy || ui.state?.focused === false) return
      const [dest] = usage.candidates(
        state.order,
        controller.installed(),
        state.key,
        data,
        state.settings.thresholds,
      )
      if (!dest) {
        monitor.stop()
        ui.showWarningMessage(
          'Relay paused the handoff. No selected fallback is below its switch point. Start a new watch after a reset.',
        )
        return
      }
      state.action = dest
      if (dest === 'cline') state.auto = false
      state.reason ??= high + '% usage'
      busy = true
      monitor.stop()
      try {
        void ui.showInformationMessage(
          'Relay · ' +
            state.reason +
            ' detected in ' +
            state.source +
            '. Preparing ' +
            providers[state.action].name +
            '.',
        )
        await deliver(state, state.reader.current)
      } catch (e) {
        ui.showErrorMessage('Relay · ' + e.message)
      } finally {
        busy = false
      }
    } catch (e) {
      if (active === state && (state.errors = (state.errors || 0) + 1) >= 3) {
        monitor.stop()
        ui.showWarningMessage('Relay stopped watching. ' + e.message)
      }
    } finally {
      polling = false
    }
  }
  ctx.subscriptions.push({ dispose: () => monitor.stop() })
  for (const key of [
    'dashboard',
    'usageSetup',
    'switch',
    'codex',
    'claude',
    'cline',
    'clear',
    'mcp',
    'history',
    'watch',
    'monitor',
    'stop',
  ]) {
    ctx.subscriptions.push(
      v.commands.registerCommand('relay.' + key, async () => {
        if (key === 'dashboard') return monitor.dashboard()
        if (key === 'usageSetup') return showSetup(ctx)
        if (busy) {
          ui.showInformationMessage('Finish the current Relay action first.')
          return
        }
        busy = true
        try {
          if (key === 'stop') {
            monitor.stop()
            return
          }
          if (key === 'monitor' || (key === 'watch' && active)) {
            if (!active) return await handle(ctx, 'watch', monitor)
            const state = active
            const pick = await ui.showQuickPick(
              [
                'Review and switch now',
                'Usage dashboard',
                'Stop watching',
                'Switch another session',
              ],
              {
                title:
                  'Relay · ' +
                  state.source +
                  ' → ' +
                  providers[state.action].name,
              },
            )
            if (!pick || active !== state) return
            if (pick === 'Usage dashboard') return monitor.dashboard()
            if (pick === 'Stop watching') return monitor.stop()
            if (pick === 'Switch another session') {
              monitor.stop()
              return await handle(ctx, 'switch', monitor)
            }
            await state.reader.poll()
            monitor.stop()
            return await deliver(
              { ...state, auto: false },
              state.reader.current,
            )
          }
          await handle(ctx, key, monitor)
        } catch (e) {
          ui.showErrorMessage('Relay · ' + e.message)
        } finally {
          busy = false
        }
      }),
    )
  }
}

async function showSetup(ctx) {
  const dir = ctx.globalStorageUri.fsPath
  const quote = (s) =>
    process.platform === 'win32'
      ? '"' + s.replaceAll('"', '') + '"'
      : "'" + s.replaceAll("'", "'\\''") + "'"
  const command =
    'node ' +
    quote(ctx.asAbsolutePath('statusline.js')) +
    ' ' +
    quote(path.join(dir, 'claude-usage.json'))
  const text = [
    '# Relay · Connect usage data',
    'Codex readings come from recent local session logs. A Codex watch uses the selected session. No credentials are required.',
    '## Claude Code CLI',
    'If your Claude CLI supports status lines, merge this snippet into your user settings (~/.claude/settings.json) and restart Claude Code. Requires Node on PATH. This changes your CLI status line. If you already use one, keep it and pipe a copy of the same JSON input into the command instead. Refresh this path after Relay updates.',
    '~~~json',
    JSON.stringify({ statusLine: { type: 'command', command } }, null, 2),
    '~~~',
    'The helper saves percentages, reset times and a timestamp only. The native VS Code chat may not invoke a CLI status line. Use the same account for the CLI and the watched chat.',
    '## Cline or custom integration',
    'Cline has no universal account quota. An optional local exporter may write the following shape to the file below. Replace example values with your own measured usage. time is Unix milliseconds and resets_at is Unix seconds. Never put tokens or transcripts here.',
    path.join(dir, 'cline-usage.json'),
    '~~~json',
    JSON.stringify(
      {
        time: 0,
        rate_limits: {
          primary: { used_percent: 0, window_minutes: 300, resets_at: 0 },
        },
      },
      null,
      2,
    ),
    '~~~',
    'Relay trusts these local readings for switching. Remove the files to disconnect and restart any active watch.',
  ].join('\n\n')
  return ui.showTextDocument(
    await v.workspace.openTextDocument({ language: 'markdown', content: text }),
  )
}
