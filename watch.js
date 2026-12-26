const fs = require('node:fs/promises')
const path = require('node:path')
const bridge = require('./bridge')
const cline = require('./cline')
const usage = require('./usage')

function errorSignal(error) {
  const code =
    error?.status ?? error?.statusCode ?? error?.code ?? error?.type ?? error
  const message = typeof error === 'string' ? error : error?.message
  if (
    String(code) === '429' ||
    /^(rate_limit_error|rate_limit_exceeded|usage_limit_reached|insufficient_quota|quota_exceeded|usageLimitExceeded)$/i.test(
      String(code),
    )
  )
    return 'Usage or rate limit'
  if (
    typeof message === 'string' &&
    /\b(usage limit|rate limit(ed)?|quota exceeded|insufficient quota|too many requests|hit your limit|out of (?:credits|extra usage))\b/i.test(
      message,
    )
  )
    return 'Usage or rate limit'
}

function signal(row, source) {
  if (!row || typeof row !== 'object') return
  if (source === 'Codex') {
    if (row.type !== 'event_msg') return
    const p = row.payload
    if (p?.type === 'error')
      return errorSignal(p.codex_error_info) || errorSignal(p)
    if (p?.type !== 'token_count') return
    const limits = p.rate_limits
    if (
      limits?.spend_control_reached === true ||
      limits?.rate_limit_reached_type
    )
      return 'Codex limit reached'
    for (const window of [limits?.primary, limits?.secondary]) {
      if (
        typeof window?.used_percent === 'number' &&
        window.used_percent >= 100 &&
        (!window.resets_at || window.resets_at > Date.now() / 1000)
      )
        return 'Codex usage at 100%'
    }
  } else if (source === 'Claude Code') {
    if (row.isSidechain) return
    if (row.type === 'system' && row.subtype === 'api_error')
      return errorSignal(row.error) || errorSignal(row.cause)
    if (
      row.type === 'assistant' &&
      (row.isApiErrorMessage === true || row.error)
    ) {
      return (
        errorSignal(row.error) ||
        errorSignal(
          row.message?.content?.find?.((b) => b.type === 'text')?.text,
        )
      )
    }
  } else if (
    source === 'Cline' &&
    (row.type === 'error' ||
      row.role === 'error' ||
      row.status === 'failed' ||
      row.status === 'error')
  ) {
    return errorSignal(row.error) || errorSignal(row)
  }
}

async function stat(file) {
  const s = await fs.lstat(file)
  if (!s.isFile())
    throw Error('The watched session is no longer a regular file.')
  return s
}

async function readSession(file, source, root) {
  const session =
    source === 'Cline'
      ? await cline.read(file)
      : await bridge.read(file, source)
  if (!session.cwd || path.resolve(session.cwd) !== path.resolve(root))
    throw Error('The session no longer matches this project.')
  return session
}

// Follow a single file. Only complete new log records can trigger a switch.
async function follow(file, source, root, options = {}) {
  const isCline = source === 'Cline'
  const meta = isCline ? file.replace(/\.messages\.json$/, '.json') : null
  let previous = await stat(file)
  let offset = previous.size
  let session = await readSession(file, source, root)
  const key = usage.keys.find((k) => usage.names[k] === source)
  let reading =
    key === 'codex'
      ? await usage.fromLog(file)
      : options.storage
        ? await usage.external(options.storage, key)
        : undefined
  let lastError, metaTime
  async function clineError() {
    const s = await stat(meta)
    if (s.size > 2097152) throw Error('Unsupported Cline metadata size.')
    const data = JSON.parse(await fs.readFile(meta, 'utf8'))
    const last = JSON.parse(await fs.readFile(file, 'utf8')).messages.at(-1)
    const reason = signal(data, source) || signal(last, source)
    return reason ? JSON.stringify([reason, data.error, last?.id]) : ''
  }
  if (isCline) {
    metaTime = (await stat(meta)).mtimeMs
    lastError = await clineError()
  }
  return {
    get reading() {
      return reading
    },
    get current() {
      return session
    },
    async poll() {
      if (key !== 'codex' && options.storage) {
        const latest = await usage.external(options.storage, key)
        if (latest && (!reading || latest.time >= reading.time))
          reading = latest
      }
      const now = await stat(file)
      const nextMeta = isCline ? (await stat(meta)).mtimeMs : null
      if (
        previous.mtimeMs === now.mtimeMs &&
        previous.size === now.size &&
        previous.ino === now.ino &&
        (!isCline || nextMeta === metaTime)
      )
        return
      const next = await readSession(file, source, root)
      let reason
      if (isCline) {
        const current = await clineError()
        if (current && current !== lastError)
          reason = 'Cline usage or rate limit'
        lastError = current
        metaTime = nextMeta
      } else {
        if (previous.ino !== now.ino || now.size < offset)
          throw Error('Log replaced. Start watching the session again.')
        const start = Math.max(offset, now.size - 1048576)
        const handle = await fs.open(file, 'r')
        try {
          const buffer = Buffer.alloc(now.size - start)
          const { bytesRead } = await handle.read(
            buffer,
            0,
            buffer.length,
            start,
          )
          const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1
          for (const line of buffer.toString('utf8', 0, end).split('\n')) {
            let row
            try {
              row = JSON.parse(line)
            } catch {
              continue
            }
            const value = usage.sample(row, source, now.mtimeMs)
            if (value && (!reading || value.time >= reading.time))
              reading = value
            reason = signal(row, source) || reason
          }
          offset = start + end
        } finally {
          await handle.close()
        }
      }
      previous = now
      session = next
      return reason
    },
  }
}
module.exports = { signal, follow }
