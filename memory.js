const fs = require('node:fs/promises')
const path = require('node:path')
const bridge = require('./bridge')
const pattern = /^relay-[a-f0-9-]{36}\.md$/
async function history(dir) {
  const names = await fs.readdir(dir).catch((e) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  const entries = []
  for (const name of names.filter((n) => pattern.test(n))) {
    const file = path.join(dir, name)
    try {
      const stat = await fs.lstat(file)
      if (!stat.isFile()) continue
      let meta = {}
      try {
        meta = JSON.parse(await fs.readFile(file + '.json', 'utf8'))
      } catch {}
      entries.push({
        name,
        file,
        time: stat.mtimeMs,
        source: meta.source,
        target: meta.target,
        parent: meta.parent,
        auto: meta.auto === true,
      })
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }
  return entries.sort((a, b) => b.time - a.time)
}
async function store(dir, content, source, target, parent, auto) {
  const file = await bridge.save(dir, content, !auto)
  await fs.writeFile(
    file + '.json',
    JSON.stringify({ source, target, parent: parent?.name, auto }),
    { mode: 0o600 },
  )
  return file
}
const marker = '\n## Earlier Relay handoffs\n'
async function withMemory(body, entries, parent) {
  if (!parent) return body
  const notes = [],
    seen = new Set()
  let current = parent
  while (current && notes.length < 4 && !seen.has(current.name)) {
    seen.add(current.name)
    const text = (await fs.readFile(current.file, 'utf8'))
      .split(marker)[0]
      .trim()
    const core = text.includes('## Conversation')
      ? text.slice(text.indexOf('## Conversation'))
      : text
    const excerpt =
      core.length > 1900
        ? core.slice(0, 650) + '\n[…]\n' + core.slice(-1200)
        : core
    notes.unshift(
      '### ' +
        new Date(current.time).toISOString() +
        ' · ' +
        current.source +
        ' → ' +
        current.target +
        '\n' +
        bridge.redact(excerpt),
    )
    current = entries.find((e) => e.name === current.parent)
  }
  return (
    body +
    marker +
    'Earlier work, oldest first. Follow the latest request above.\n\n' +
    notes.join('\n\n') +
    '\n'
  )
}
module.exports = { history, store, withMemory }
