// «Usar este equipo desde fuera» (plan «Entornos», E3) contra un Rinari
// Gateway real (tests/ui/gateway.mjs): esta app se ofrece por su servidor y
// otra ventana, emparejada con el mismo servidor, la usa desde fuera.
//   1. Apagado por defecto; encendido, se registra y sale en la lista del servidor.
//   2. La ventana de fuera habla con el Rinari de este equipo: su `hello`, una
//      conversación con su origen y los eventos de esa conversación.
//   3. El indicador y el registro de la app dicen quién la usa.
//   4. Una subida desde fuera queda en la carpeta de subidas de esta app.
//   5. Con la ventana oculta, Rinari navega, hace clic y captura (R10); la
//      captura se lee por rangos a través del Gateway y no sale en blanco.
//      Mientras la ventana se muestra sin verse para el primer cuadro, un
//      clic físico donde estaba Rinari llega a la ventana de debajo.
//   6. «Cortar» cierra la ventana de fuera y el servidor la ve sin conexión.
// Sin Gateway queda la parte de la app: el interruptor y su estado.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { BrowserWindow, nativeImage, screen } = require('electron')
const { click, clickText, delay, evaluate, input, menuShortcut, report, scenario, screenshot, useLocalModel, wait, ui } = require('../harness.cjs')

const gatewayFile = join(ui.data, 'gateway.json')
const gateway = existsSync(gatewayFile) ? JSON.parse(readFileSync(gatewayFile, 'utf8')) : null
const SITE = join(ui.data, 'site.json')

const outside = () => evaluate('window.rinariDesktop.engines.outside()')

async function openServers() {
  await menuShortcut('settings', 'CmdOrCtrl+,')
  await clickText('Entornos', 'nav button')
  await wait(`Boolean(document.querySelector('[data-testid="outside-settings"]'))`)
}

/**
 * Clics físicos del sistema con PowerShell ya preparado (`clicker.ps1`): la
 * aparición del primer cuadro dura menos de un segundo, y compilar el tipo de
 * C# en cada clic llegaría tarde. `sendInputEvent` no sirve aquí: va directo a
 * un webContents y se salta el orden de las ventanas.
 */
function physicalClicker() {
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(__dirname, 'clicker.ps1')],
    { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true },
  )
  let buffer = ''
  const waiters = []
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString()
    for (let index = buffer.indexOf('\n'); index >= 0; index = buffer.indexOf('\n')) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      waiters.shift()?.(line)
    }
  })
  const nextLine = (label, ms = 30_000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`clicker: ${label} timed out`)), ms)
      waiters.push((line) => {
        clearTimeout(timer)
        resolve(line)
      })
    })
  return {
    ready: nextLine('ready'),
    click(x, y) {
      const done = nextLine('click', 5_000)
      child.stdin.write(`${x} ${y}\n`)
      return done
    },
    close() {
      child.stdin.end()
      child.kill()
    },
  }
}

async function panelCookie() {
  const signIn = await fetch(`${gateway.panel}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-rinari-panel': '1' },
    body: JSON.stringify({ password: gateway.password }),
  })
  assert.equal(signIn.status, 204, 'panel sign-in')
  return signIn.headers.get('set-cookie').split(';')[0]
}

/** Otro dispositivo emparejado con el mismo servidor: el que usa este equipo desde fuera. */
async function pairAnotherDevice(name) {
  const cookie = await panelCookie()
  const code = await fetch(`${gateway.panel}/api/devices/pair`, { method: 'POST', headers: { cookie, 'x-rinari-panel': '1' } })
  assert.equal(code.status, 200, 'pairing code')
  const paired = await fetch(`${gateway.remote}/remote/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: (await code.json()).code, name }),
  })
  assert.equal(paired.status, 201, 'second device paired')
  return (await paired.json()).token
}

/** Una ventana remota: un WebSocket al Gateway con `?environment=`. */
function remoteWindow(token, environment) {
  const url = new URL('/remote/v1/engine', gateway.remote)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('environment', environment)
  const socket = new WebSocket(url.toString(), { headers: { authorization: `Bearer ${token}` } })
  const frames = []
  const waiters = new Set()
  let closed = null
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    frames.push(frame)
    for (const waiter of [...waiters]) waiter()
  })
  socket.addEventListener('close', (event) => {
    closed = event.code
    for (const waiter of [...waiters]) waiter()
  })
  let ids = 0
  /** El primer mensaje desde `from` que cumple `predicate`. */
  const next = (predicate, label, timeout = 60_000, from = 0) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const found = frames.slice(from).find(predicate)
        if (found) {
          waiters.delete(check)
          clearTimeout(timer)
          resolve(found)
        } else if (closed !== null) {
          waiters.delete(check)
          clearTimeout(timer)
          reject(new Error(`${label}: socket closed (${closed})`))
        }
      }
      const timer = setTimeout(() => {
        waiters.delete(check)
        reject(new Error(`${label}: timed out; saw ${frames.map((f) => f.event ?? f.type ?? f.id).join(', ')}`))
      }, timeout)
      waiters.add(check)
      check()
    })
  return {
    frames,
    next,
    closedCode: () => closed,
    whenClosed: (timeout = 30_000) =>
      new Promise((resolve, reject) => {
        const check = () => {
          if (closed !== null) {
            waiters.delete(check)
            clearTimeout(timer)
            resolve(closed)
          }
        }
        const timer = setTimeout(() => reject(new Error('window not closed')), timeout)
        waiters.add(check)
        check()
      }),
    async call(method, params = {}) {
      const id = `ext-${++ids}`
      socket.send(JSON.stringify({ id, method, params }))
      const answer = await next((frame) => frame.id === id, method)
      assert.equal(answer.ok, true, `${method}: ${JSON.stringify(answer.error)}`)
      return answer.result
    },
    close: () => socket.close(),
  }
}

/** Una captura de verdad: más de un color en sus píxeles. */
function notBlank(png) {
  const image = nativeImage.createFromBuffer(png)
  const { width, height } = image.getSize()
  const bitmap = image.toBitmap()
  const colors = new Set()
  for (let i = 0; i < bitmap.length && colors.size < 8; i += 4 * 97) colors.add(bitmap.readUInt32LE(i))
  return { width, height, colors: colors.size }
}

async function exercise() {
  await openServers()
  const toggle = '[data-testid="outside-toggle"]'
  if (!gateway) {
    // Sin servidor emparejado, la sección pide emparejar primero.
    await wait(`document.querySelector('[data-testid="outside-settings"]').innerText.includes('Primero empareja')`)
    report({ skipped: ['real Gateway: set RINARI_E2E_GATEWAY and RINARI_E2E_GATEWAY_ENGINE'] })
    return
  }

  // -- 1. emparejar y ofrecer este equipo --------------------------------------------
  await input('#server-link', gateway.uri)
  await clickText('Emparejar')
  await wait(`document.body.innerText.includes('Emparejado con 127.0.0.1:')`, 30_000)
  await wait(`document.querySelector(${JSON.stringify(toggle)})?.getAttribute('aria-checked') === 'false'`)
  assert.equal((await outside()).remote, null, 'off by default')
  await useLocalModel({ engine: 'local' })
  await click(toggle)
  await wait(`document.querySelector('[data-testid="outside-status"]')?.dataset.state === 'online'`, 60_000)
  await screenshot('offered')
  const local = await evaluate('window.rinariDesktop.engine.status()')
  const environment = local.environment?.id
  assert.ok(environment, 'this computer says which environment it is')

  const token = await pairAnotherDevice('Portátil')
  const listed = await (await fetch(`${gateway.remote}/remote/v1/environments`, { headers: { authorization: `Bearer ${token}` } })).json()
  const mine = listed.environments.find((row) => row.id === environment)
  assert.equal(mine?.kind, 'pc', `the server lists this computer: ${JSON.stringify(listed)}`)
  assert.equal(mine.state, 'online')

  // -- 2. otra ventana lo usa desde fuera ------------------------------------------
  const win = remoteWindow(token, environment)
  const hello = await win.next((frame) => frame.type === 'hello', 'hello')
  assert.equal(hello.environment?.id, environment, 'the window talks to this computer')
  // E4: the Rinari of this computer knows the server it is offered through and
  // its chats (host.declare), so a conversation here can deliver through them.
  let declared = null
  for (let tries = 0; tries < 50 && declared?.host?.server?.online !== true; tries++) {
    declared = await win.call('environment.get', {})
    if (declared?.host?.server?.online !== true) await delay(200)
  }
  assert.equal(declared?.host?.kind, 'desktop', `declared host: ${JSON.stringify(declared?.host)}`)
  assert.equal(declared.host.server?.online, true, `the server is connected: ${JSON.stringify(declared.host)}`)
  assert.ok(declared.host.server.name, 'the server says its name')
  assert.ok(Array.isArray(declared.host.server.channels), 'and its chats')
  await wait(`Boolean(document.querySelector('[data-testid="outside-indicator"]')?.getAttribute('aria-label')?.includes('Portátil'))`, 30_000)
  await wait(`document.querySelector('[data-testid="outside-windows"]')?.innerText.includes('Portátil')`)
  await screenshot('in-use')

  const created = await win.call('session.create', { chat: true, title: 'Desde fuera', mode: 'build', permission_profile: 'workspace' })
  const sessionId = created.session?.id
  assert.ok(sessionId, `a conversation created from outside: ${JSON.stringify(created)}`)
  await win.call('session.turn.start', { session_id: sessionId, message: 'hola desde fuera' })
  const started = await win.next((frame) => frame.event === 'turn.started' && frame.payload?.session_id === sessionId, 'turn.started')
  assert.equal(started.payload.via?.label, 'Portátil', `the message keeps where it came from: ${JSON.stringify(started.payload.via)}`)
  await win.next((frame) => frame.event === 'turn.completed' && frame.payload?.session_id === sessionId, 'turn.completed')
  await wait(`document.querySelector('[data-testid="outside-log"]')?.innerText.includes('Portátil (escritorio) escribió en una conversación')`, 30_000)
  // La conversación nacida fuera también está en la lista de este equipo.
  await wait(`Boolean(document.querySelector('aside')?.innerText.includes('Desde fuera'))`, 30_000)

  // -- 3. una subida desde fuera -----------------------------------------------------
  const upload = await fetch(`${gateway.remote}/remote/v1/uploads?environment=${encodeURIComponent(environment)}&name=nota.txt`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
    body: 'nota desde el portátil\n'.repeat(30_000),
  })
  assert.equal(upload.status, 201, `upload: ${await upload.clone().text()}`)
  const uploaded = await upload.json()
  assert.ok(uploaded.path.replace(/\\/g, '/').includes('/profile/remote-uploads/'), `kept in this app's uploads: ${uploaded.path}`)
  assert.equal(readFileSync(uploaded.path, 'utf8'), 'nota desde el portátil\n'.repeat(30_000))

  // -- 4. el navegador con la ventana oculta (R10) ------------------------------------
  // Como la deja quien se va: cerrada a la bandeja (por defecto). Con
  // RINARI_UI_OUTSIDE_WINDOW=minimize, minimizada; con =visible, a la vista
  // (el control: si falla también así, el problema no es la ventana oculta).
  const away = process.env.RINARI_UI_OUTSIDE_WINDOW ?? 'hide'
  // Mostrarla para el primer cuadro la sube encima de las demás: en ese rato
  // tiene que dejar pasar el ratón. Una ventana de prueba fija encima cubre la
  // zona de Rinari (así un clic nunca cae en otra app del equipo), y Rinari
  // también se fija encima para que su aparición quede sobre ella.
  const rect = ui.win.isMaximized() ? screen.getDisplayMatching(ui.win.getBounds()).workArea : ui.win.getBounds()
  const point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  let below = null
  let clicker = null
  let ghost = null
  let ghostClick = null
  let watcher = null
  if (away !== 'visible') {
    await ui.win.webContents.executeJavaScript(`window.__outsideHits = 0; addEventListener('mousedown', () => window.__outsideHits++, true); true`)
    clicker = physicalClicker()
    await clicker.ready
  }
  if (away === 'hide') ui.win.hide()
  else if (away === 'minimize') ui.win.minimize()
  if (away !== 'visible') {
    below = new BrowserWindow({
      ...rect,
      show: false,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      backgroundColor: '#20303a',
      webPreferences: { partition: 'outside-host-below' },
    })
    await below.loadURL(`data:text/html,${encodeURIComponent('<body style="margin:0;height:100vh"></body>')}`)
    // Por `executeJavaScript`, como en la ventana de Rinari: no depende de la política de scripts de la página.
    await below.webContents.executeJavaScript(`window.hits = 0; addEventListener('mousedown', () => window.hits++, true); true`)
    below.showInactive()
    ui.win.setAlwaysOnTop(true)
    watcher = setInterval(() => {
      if (ghost || !ui.win.isVisible()) return
      ghost = { opacity: ui.win.getOpacity(), bounds: ui.win.getBounds() }
      ghostClick = clicker.click(point.x, point.y)
    }, 10)
  }
  await delay(1500)
  const mark = win.frames.length
  await win.call('session.turn.start', { session_id: sessionId, message: 'NAVEGA' })
  // El clic pide permiso: se aprueba desde fuera, como haría quien usa el celular.
  const approved = new Set()
  let done = null
  while (!done) {
    const frame = await win.next(
      (f) =>
        f.payload?.session_id === sessionId &&
        ((f.event === 'approval.requested' && !approved.has(f.payload.approval_id)) || f.event === 'turn.completed' || f.event === 'turn.failed'),
      'browser turn',
      120_000,
      mark,
    )
    if (frame.event !== 'approval.requested') done = frame
    else {
      approved.add(frame.payload.approval_id)
      await win.call('approval.resolve', { approval_id: frame.payload.approval_id, decision: 'allow_once' })
    }
  }
  if (watcher) {
    clearInterval(watcher)
    const clicked = ghostClick ? await ghostClick.catch((error) => String(error)) : null
    const belowHits = await below.webContents.executeJavaScript('window.hits')
    const rinariHits = await ui.win.webContents.executeJavaScript('window.__outsideHits')
    const handle = (window) => window.getNativeWindowHandle().readBigUInt64LE(0).toString()
    const where = {
      clicked,
      below: { handle: handle(below), bounds: below.getBounds(), visible: below.isVisible(), onTop: below.isAlwaysOnTop() },
      rinari: { handle: handle(ui.win), pid: process.pid },
      ghost,
      point,
      belowHits,
      rinariHits,
    }
    below.destroy()
    ui.win.setAlwaysOnTop(false)
    clicker.close()
    assert.ok(ghost, 'the window was shown for a first frame during the hidden browser turn')
    assert.equal(ghost.opacity, 0, `shown without being seen: ${JSON.stringify(ghost)}`)
    assert.match(String(clicked), /^clicked /, `the physical click ran: ${JSON.stringify(where)}`)
    assert.equal(rinariHits, 0, `the invisible window let the click through: ${JSON.stringify(where)}`)
    assert.equal(belowHits, 1, `the click reached the window under it: ${JSON.stringify(where)}`)
  }
  // Al terminar sigue como la dejaron: oculta o minimizada.
  if (away === 'hide') assert.equal(ui.win.isVisible(), false, 'the window stayed hidden during the browser turn')
  if (away === 'minimize') assert.equal(ui.win.isMinimized(), true, 'the window stayed minimized during the browser turn')
  ui.win.show()
  if (away === 'minimize') ui.win.restore()
  for (let tries = 0; tries < 40 && ui.win.getOpacity() !== 1; tries++) await delay(50)
  assert.equal(ui.win.getOpacity(), 1, 'the window is opaque again once brought up')
  const tools = win.frames
    .slice(mark)
    .filter((frame) => ['tool.completed', 'tool.failed', 'tool.cancelled'].includes(frame.event) && frame.payload?.session_id === sessionId)
  const byName = (name) => tools.find((frame) => frame.event === 'tool.completed' && (frame.payload?.tool === name || frame.payload?.name === name))
  const summary = tools.map((frame) =>
    frame.event === 'tool.completed'
      ? `${frame.payload?.tool ?? frame.payload?.name}:ok`
      : `${frame.payload?.tool ?? frame.payload?.name}:${frame.event} ${JSON.stringify(frame.payload?.error ?? frame.payload).slice(0, 400)}`,
  )
  assert.equal(done.event, 'turn.completed', `browser turn: ${JSON.stringify(done.payload)} tools ${summary.join(', ')}`)
  for (const name of ['browser.open', 'browser.click', 'browser.screenshot']) {
    const tool = byName(name)
    assert.ok(tool, `${name} ran: ${summary.join(', ')}; events ${win.frames.slice(mark).filter((f) => f.event && !/delta|usage|preparing/.test(f.event)).map((f) => (f.event.startsWith('tool.') ? `${f.event}(${f.payload?.tool ?? f.payload?.name})` : f.event)).join(', ')}`)
    assert.notEqual(tool.payload.status, 'failed', `${name} worked with the window hidden: ${JSON.stringify(tool.payload).slice(0, 600)}`)
  }
  const shot = byName('browser.screenshot')
  const artifact = JSON.stringify(shot.payload).match(/artifact:\/\/[^"\\]+/)
  assert.ok(artifact, `the screenshot is an artifact: ${JSON.stringify(shot.payload).slice(0, 600)}`)
  const image = await fetch(
    `${gateway.remote}/remote/v1/files/artifact?environment=${encodeURIComponent(environment)}&uri=${encodeURIComponent(artifact[0])}`,
    { headers: { authorization: `Bearer ${token}` } },
  )
  assert.equal(image.status, 200, 'the screenshot is read through the server')
  const pixels = notBlank(Buffer.from(await image.arrayBuffer()))
  assert.ok(pixels.width > 100 && pixels.colors > 1, `the screenshot is not blank: ${JSON.stringify(pixels)}`)
  const site = JSON.parse(readFileSync(SITE, 'utf8'))
  assert.ok(site.clicked, 'the click reached the page')

  // -- 5. «Cortar» ---------------------------------------------------------------------
  // El aviso es un icono de la barra: «Cortar» está en su panel.
  await click('[data-testid="outside-indicator"]')
  await wait(`document.querySelector('[data-testid="outside-pop-names"]')?.innerText.includes('Portátil')`)
  await screenshot('outside-pop')
  await click('[data-testid="outside-cut"]')
  assert.equal(await win.whenClosed(), 1012, 'the window from outside is closed')
  await wait(`!document.querySelector('[data-testid="outside-indicator"]')`)
  const after = await (await fetch(`${gateway.remote}/remote/v1/environments`, { headers: { authorization: `Bearer ${token}` } })).json()
  assert.equal(after.environments.find((row) => row.id === environment)?.state, 'offline', 'the server sees it offline')
  assert.equal((await outside()).remote, null, '«Cortar» turns it off')
  await screenshot('cut')
  report({ environment, uploaded: uploaded.path, screenshot: pixels, tools: summary, approvedFromOutside: approved.size })
}

scenario(async () => {
  await exercise()
}, { timeout: 420_000 })
