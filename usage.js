const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const keys = ['claude', 'codex', 'cline']
const names = { claude: 'Claude Code', codex: 'Codex', cline: 'Cline' }
function prefs(raw = {}) {
  const order = [
    ...new Set([...(Array.isArray(raw?.order) ? raw.order : []), ...keys]),
  ].filter((k) => keys.includes(k))
  const thresholds = {}
  for (const k of keys) {
    const n = raw?.thresholds?.[k]
    thresholds[k] = Number.isInteger(n) && n >= 50 && n <= 100 ? n : 90
  }
  return { order, thresholds }
}
function windows(raw) {
  const values = []
  for (const [key, label] of [
    ['primary', 'Primary'],
    ['secondary', 'Secondary'],
    ['five_hour', '5 hours'],
    ['seven_day', '7 days'],
    ['spend_limit', 'Spend'],
  ]) {
    const w = raw?.[key],
      used = w?.used_percent ?? w?.used_percentage
    if (!Number.isFinite(used) || used < 0 || used > 100) continue
    const reset = w.resets_at
    const minutes = w.window_minutes
    values.push({
      label:
        minutes === 300
          ? '5 hours'
          : minutes === 10080
            ? '7 days'
            : Number.isInteger(minutes) && minutes > 0
              ? minutes + ' min'
              : label,
      used,
      reset:
        Number.isFinite(reset) && reset > 0 && reset < 1e11
          ? reset * 1000
          : null,
    })
  }
  return values
}
function sample(row, source, time = Date.now()) {
  let raw
  if (
    source === 'Codex' &&
    row?.type === 'event_msg' &&
    row.payload?.type === 'token_count'
  )
    raw = row.payload.rate_limits
  if (source === 'Claude Code' && row?.type === 'rate_limit_event')
    raw = row.rate_limits
  const data = windows(raw)
  if (!data.length) return
  const stamp = Date.parse(row.timestamp)
  return { time: Number.isFinite(stamp) ? stamp : time, windows: data }
}
function peak(reading, now = Date.now()) {
  if (!reading || reading.time > now + 60000) return
  const valid = reading.windows.filter((w) =>
    w.reset ? w.reset > now : now - reading.time < 900000,
  )
  if (valid.length) return Math.max(...valid.map((w) => w.used))
}
function crossed(reading, n, now = Date.now()) {
  const p = peak(reading, now)
  return p >= n ? p : undefined
}
function candidates(
  order,
  installed,
  source,
  readings,
  limits,
  now = Date.now(),
) {
  return order.filter(
    (k) =>
      k !== source &&
      installed.includes(k) &&
      crossed(readings[k], limits[k], now) === undefined,
  )
}
async function smallJson(file) {
  const st = await fs.lstat(file)
  if (!st.isFile() || st.size > 16384) return
  return JSON.parse(await fs.readFile(file, 'utf8'))
}
async function external(storage, key) {
  try {
    const d = await smallJson(path.join(storage, key + '-usage.json'))
    const data = windows(d?.rate_limits)
    if (
      data.length &&
      Number.isFinite(d.time) &&
      d.time > 0 &&
      d.time <= Date.now() + 60000
    )
      return { time: d.time, windows: data }
  } catch {}
}
async function fromLog(file) {
  const st = await fs.lstat(file)
  if (!st.isFile()) return
  const h = await fs.open(file, 'r')
  try {
    const size = Math.min(1048576, st.size),
      buf = Buffer.alloc(size)
    await h.read(buf, 0, size, st.size - size)
    const lines = buf.toString('utf8').split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"rate_limits"')) continue
      try {
        const info = sample(JSON.parse(lines[i]), 'Codex', st.mtimeMs)
        if (info) return info
      } catch {}
    }
  } finally {
    await h.close()
  }
}
// Only inspect bounded tails of recent session files. No transcript text reaches the webview.
async function codex(base) {
  base =
    base ||
    path.join(
      process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
      'sessions',
    )
  if (!path.isAbsolute(base)) return
  const files = []
  async function scan(dir, depth) {
    if (files.length >= 40) return
    const list = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    list.sort((a, b) => b.name.localeCompare(a.name))
    for (const entry of list) {
      if (files.length >= 40) break
      const file = path.join(dir, entry.name)
      if (depth && entry.isDirectory()) await scan(file, depth - 1)
      if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(file)
    }
  }
  await scan(base, 3)
  const latest = await Promise.all(
    files.map(async (file) => ({
      file,
      time: (await fs.stat(file).catch(() => null))?.mtimeMs || 0,
    })),
  )
  let best
  for (const item of latest.sort((a, b) => b.time - a.time).slice(0, 8)) {
    if (best && item.time < best.time) break
    const r = await fromLog(item.file).catch(() => null)
    if (r && (!best || r.time > best.time)) best = r
  }
  return best
}
async function snapshot(storage, dir) {
  const [claude, cline, c] = await Promise.all([
    external(storage, 'claude'),
    external(storage, 'cline'),
    codex(dir),
  ])
  return { claude, cline, codex: c }
}
module.exports = {
  keys,
  names,
  prefs,
  windows,
  sample,
  peak,
  crossed,
  candidates,
  external,
  fromLog,
  codex,
  snapshot,
}
