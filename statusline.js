// Optional Claude Code status line. Only validated numeric quota fields are saved.
const fs = require('node:fs')
const path = require('node:path')
const { windows } = require('./usage')
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (s) => {
  if (input.length < 1048576) input += s
})
process.stdin.on('end', () => {
  try {
    const { rate_limits } = JSON.parse(input)
    const data = windows(rate_limits)
    if (!data.length) return
    const file = process.argv[2]
    const clean = {}
    for (const key of ['five_hour', 'seven_day', 'spend_limit']) {
      const [w] = windows({ [key]: rate_limits[key] })
      if (w)
        clean[key] = {
          used_percentage: w.used,
          ...(w.reset ? { resets_at: w.reset / 1000 } : {}),
        }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const tmp = file + '.' + process.pid + '.tmp'
    fs.writeFileSync(
      tmp,
      JSON.stringify({ time: Date.now(), rate_limits: clean }),
      { mode: 0o600, flag: 'wx' },
    )
    fs.renameSync(tmp, file)
    process.stdout.write(
      data.map((w) => w.label + ' ' + Math.round(w.used) + '%').join(' · '),
    )
  } catch {}
})
