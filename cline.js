const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')

async function json(file, limit) {
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.size > limit)
    throw Error('Unsupported Cline file or size. Use the clipboard option.')
  return JSON.parse(await fs.readFile(file, 'utf8'))
}

async function metadata(file) {
  if (!file.endsWith('.messages.json'))
    throw Error('Choose a Cline .messages.json file.')
  const meta = await json(
    file.slice(0, -'.messages.json'.length) + '.json',
    2097152,
  )
  return { cwd: meta.workspace_root || meta.cwd, id: meta.session_id }
}

async function sessions(root, override) {
  const base = override || path.join(os.homedir(), '.cline', 'data', 'sessions')
  if (!path.isAbsolute(base))
    throw Error('Use an absolute Cline sessions path.')
  const entries = await fs.readdir(base, { withFileTypes: true }).catch((e) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  const found = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const file = path.join(base, entry.name, entry.name + '.messages.json')
    try {
      const { cwd, id } = await metadata(file)
      if (!cwd || path.resolve(cwd) !== path.resolve(root) || id !== entry.name)
        continue
      const stat = await fs.lstat(file)
      if (stat.isFile())
        found.push({ label: 'Cline task ' + id, file, time: stat.mtimeMs })
    } catch (e) {
      if (e.code === 'EACCES') throw e
      // Ignore incomplete sessions being written by Cline.
    }
  }
  return found.sort((a, b) => b.time - a.time)
}

async function read(file) {
  const { cwd, id } = await metadata(file)
  const data = await json(file, 32 * 1024 * 1024)
  if (!id || data.sessionId !== id || !Array.isArray(data.messages))
    throw Error('Cline session metadata and transcript do not match.')
  const messages = []
  for (const item of data.messages) {
    if (!['assistant', 'user'].includes(item?.role)) continue
    const text =
      typeof item.content === 'string'
        ? item.content
        : Array.isArray(item.content)
          ? item.content
              .filter((c) => c?.type === 'text' && typeof c.text === 'string')
              .map((c) => c.text)
              .join('\n')
          : ''
    const clean = text
      .replace(/<environment_details>[\s\S]*?<\/environment_details>/gi, '')
      .trim()
    if (clean) messages.push({ role: item.role, text: clean })
  }
  return { cwd, messages }
}

// Cline 4.1 reads the current editor selection, not a file URI.
async function attach(v, file, content) {
  await v.commands.executeCommand('claude-dev.SidebarProvider.focus')
  const doc = await v.workspace.openTextDocument(v.Uri.file(file))
  const editor = await v.window.showTextDocument(doc, { preview: true })
  if (editor !== v.window.activeTextEditor || doc.getText() !== content)
    throw Error('The active editor changed. Use Copy full handoff.')
  const range = new v.Selection(
    doc.positionAt(0),
    doc.positionAt(content.length),
  )
  editor.selection = range
  await v.commands.executeCommand('cline.addToChat', range, [])
}
module.exports = { sessions, read, attach }
