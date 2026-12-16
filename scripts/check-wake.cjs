// «Oye Rinari» de punta a punta, sin micrófono: el worker empaquetado corre en
// un utilityProcess de Electron, como en la app, y escucha archivos WAV (mono,
// 16 kHz, 16 bits) bloque a bloque. Dice la puntuación más alta de cada uno.
//
//   electron scripts/check-wake.cjs --worker <voice-worker.cjs> --models <dir> --samples <dir> [--out <json>]
//
// «pos_…» es la frase: dice cuántas oye en cada nivel. «neg_…» es habla que no
// debe despertarlo nunca: una sola que pase el nivel normal es un fallo. Lo
// demás (el nombre solo, por ejemplo) se informa sin juzgarlo.
const { app, utilityProcess } = require('electron')
const { readdirSync, readFileSync, mkdirSync, writeFileSync } = require('node:fs')
const { dirname, join, resolve } = require('node:path')

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith('--')) pairs.push([value.slice(2), all[index + 1]])
    return pairs
  }, []),
)
const FRAME = 1280
const LEAD_MS = 2000
const TAIL_MS = 1000
const THRESHOLDS = { high: 0.6, normal: 0.9, low: 0.98 }

/** Las muestras PCM16 de un WAV mono de 16 kHz (busca el bloque «data»). */
function readWav(file) {
  const bytes = readFileSync(file)
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') throw new Error(`${file}: not a WAV`)
  let offset = 12
  let format = null
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString('ascii', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') format = { channels: bytes.readUInt16LE(body + 2), rate: bytes.readUInt32LE(body + 4), bits: bytes.readUInt16LE(body + 14) }
    if (id === 'data') {
      if (!format || format.channels !== 1 || format.rate !== 16000 || format.bits !== 16) throw new Error(`${file}: needs mono 16 kHz 16-bit`)
      const samples = new Int16Array(size / 2)
      for (let i = 0; i < samples.length; i++) samples[i] = bytes.readInt16LE(body + i * 2)
      return samples
    }
    offset = body + size + (size % 2)
  }
  throw new Error(`${file}: no data`)
}

/** Silencio antes (el detector se calienta con 16 bloques) y después de la frase. */
function padded(samples) {
  const lead = (LEAD_MS / 1000) * 16000
  const tail = (TAIL_MS / 1000) * 16000
  const total = Math.ceil((lead + samples.length + tail) / FRAME) * FRAME
  const out = new Int16Array(total)
  out.set(samples, lead)
  return out
}

let child
let finished = false
const timeout = setTimeout(() => finish({ ok: false, error: 'timed out' }), 180_000)
function finish(report) {
  if (finished) return
  finished = true
  clearTimeout(timeout)
  child?.kill()
  const text = JSON.stringify(report, null, 2)
  if (args.out) {
    mkdirSync(dirname(resolve(args.out)), { recursive: true })
    writeFileSync(resolve(args.out), text + '\n')
  }
  console.log(text)
  app.exit(report.ok ? 0 : 1)
}

app.whenReady().then(() => {
  const files = readdirSync(resolve(args.samples)).filter((name) => name.endsWith('.wav')).sort()
  const queue = files.map((name) => ({ name, frames: padded(readWav(join(resolve(args.samples), name))) }))
  const results = []
  const elapsed = []
  let current = null
  let index = 0
  let sentAt = 0

  const next = () => {
    if (!current || index * FRAME >= current.frames.length) {
      if (current) results.push({ file: current.name, max: Number(current.max.toFixed(6)) })
      current = queue.shift() ?? null
      index = 0
      if (!current) return done()
      current.max = 0
    }
    const pcm = current.frames.slice(index * FRAME, (index + 1) * FRAME)
    sentAt = performance.now()
    child.postMessage({ type: 'frame', pcm: pcm.buffer, reset: index === 0 })
    index += 1
  }

  const done = () => {
    const sorted = elapsed.slice(20).sort((a, b) => a - b)
    const verdicts = results.map((result) => {
      const kind = result.file.startsWith('pos_') ? 'phrase' : result.file.startsWith('neg_') ? 'speech' : 'other'
      const woke = Object.fromEntries(Object.entries(THRESHOLDS).map(([level, value]) => [level, result.max >= value]))
      return { ...result, kind, woke }
    })
    const phrases = verdicts.filter((item) => item.kind === 'phrase')
    const heard = Object.fromEntries(Object.keys(THRESHOLDS).map((level) => [level, `${phrases.filter((item) => item.woke[level]).length}/${phrases.length}`]))
    const falseWakes = verdicts.filter((item) => item.kind === 'speech' && item.woke.normal).map((item) => item.file)
    finish({
      ok: falseWakes.length === 0,
      heard,
      false_wakes: falseWakes,
      electron: process.versions.electron,
      frames: elapsed.length,
      p90_ms: Number((sorted[Math.floor(sorted.length * 0.9)] ?? 0).toFixed(2)),
      thresholds: THRESHOLDS,
      results: verdicts,
    })
  }

  child = utilityProcess.fork(resolve(args.worker), [], { stdio: 'inherit', serviceName: 'Rinari wake check' })
  child.on('exit', (code) => finish({ ok: false, error: `worker exited: ${code}` }))
  child.on('message', (data) => {
    if (data.type === 'error') return finish({ ok: false, error: data.message })
    if (data.type === 'frame') {
      elapsed.push(performance.now() - sentAt)
      current.max = Math.max(current.max, data.score)
    }
    if (data.type === 'ready' || data.type === 'frame') next()
  })
  child.postMessage({ type: 'init', threshold: THRESHOLDS.normal, directory: resolve(args.models) })
}).catch((error) => finish({ ok: false, error: String(error) }))
