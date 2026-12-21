/**
 * Host del browser nativo: ejecuta lo que el Engine pide (documento 03 §5, §6).
 *
 * El Engine emite `host.browser.request` como evento efímero y espera un
 * `host.browser.reply`. Main intercepta esas solicitudes y **nunca** las
 * entrega al renderer como eventos de conversación (§5.4): no son actividad
 * del usuario y no pertenecen al timeline.
 *
 * La allowlist se cumple dos veces, aquí y en el Engine. Que esté en los dos
 * extremos no es redundancia por gusto: la sonda de viabilidad midió que desde
 * una sesión page-level responden `Target.getTargets`, `Browser.getVersion` y
 * `Browser.setDownloadBehavior`, y que la enumeración cruza particiones. Una
 * operación que se colara tendría ámbito mayor que su propio target, así que
 * ninguno de los dos lados confía en que el otro filtre.
 */

import { randomUUID } from 'node:crypto'
import { isAbsolute } from 'node:path'

import { app, systemPreferences } from 'electron'

import type { BrowserRegistry, ContextEntry, TargetEntry } from './BrowserRegistry'
import {
  RequestLedger,
  fingerprintOf,
  hostRequestOf,
  isHostChannelEvent,
  isNavigableUrl,
  missingTargetMessage,
  resolveOperation,
  withCaptureRetries,
  type HostRequest,
} from './operations'
import { verifyUploadFile } from './uploadProvenance'
import { HOLD_PROBE, OwnerActivity, type OwnerInputKind } from './ownerActivity'
import { AgentCursor, type Point } from './agentCursor'
import { loadPage } from './loadPage'

export type { HostRequest }

/**
 * Capabilities que este host anuncia al registrarse (§5.2).
 *
 * `browser_element_ids_v1`: sabe correr una función sobre el nodo que nombró
 * una captura (`page.evaluateOnNode`). Sin ella el Engine lo busca por su caja.
 */
export const HOST_CAPABILITIES = ['browser_native_view_v1', 'browser_element_ids_v1'] as const
const MAX_REPLY_BYTES = 8 * 1024 * 1024
const REPLY_ENVELOPE_BYTES = 1_024

function encodedPngBytes(bytes: number): number {
  return Math.ceil(bytes / 3) * 4 + REPLY_ENVELOPE_BYTES
}

/**
 * La que el Engine tiene que anunciar para que registrarse tenga sentido.
 * Sin ella no se le manda `host.browser.register`: el §5.2 pide que un Engine
 * antiguo se degrade, no que reciba métodos desconocidos repetidamente.
 */
export const ENGINE_BROKER_CAPABILITY = 'browser_host_bridge_v1'

/** Tope propio de operaciones a la vez; el Engine tiene el suyo (§5.4). */
const MAX_CONCURRENT = 8
/** Cada cuánto, como mucho, se le cuenta al Engine que el dueño sigue (#46). */
const OWNER_REPORT_MS = 300
/** Mundo aislado donde se mira el foco: la página no lo ve. */
const OWNER_WORLD = 1_046
/** Una captura por CDP que no vuelve en este tiempo cae a `capturePage`. */
const CDP_CAPTURE_MS = 5_000

export interface HostBinding {
  binding_id: string
  engine_instance_id: string
  generation: number
}

export interface NativeBrowserHostDeps {
  registry: BrowserRegistry
  /** Envía un método al Engine; es el canal privado de stdio (§5.1). */
  request: (method: string, params: unknown) => Promise<unknown>
  onError?: (message: string, detail?: unknown) => void
  /** Algo cambió en el contexto de esta sesión y la UI debe refrescarse. */
  onContextChanged?: (sessionId: string) => void
  /** Retira el foco de cualquier página remota y lo devuelve al renderer. */
  focusTrustedRenderer?: () => void
  /** ¿Tiene la ventana de Rinari el foco del sistema? (#46) */
  windowFocused?: () => boolean
}

/** Lo que produjo una ejecución: resultado o error, nunca ambos. */
type ExecutionOutcome =
  | { result: Record<string, unknown>; failure?: undefined }
  | { failure: OperationError; result?: undefined }

class OperationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message)
  }
}

/** Sin pestaña donde operar (P6): el mensaje dice cómo seguir. */
function missingTarget(context: { targets: Map<string, unknown> }, targetId: string | null): OperationError {
  return new OperationError('TARGET_NOT_FOUND', missingTargetMessage(targetId, context.targets.size))
}

/** `capturePage` con reintentos ante un fallo pasajero del compositor (P5). */
async function capturePageRetrying(contents: Electron.WebContents): Promise<Electron.NativeImage> {
  const outcome = await withCaptureRetries(() => contents.capturePage(), {
    repaint: () => contents.invalidate(),
    stillThere: () => !contents.isDestroyed(),
  })
  if (outcome.ok) return outcome.value
  throw new OperationError(
    'CAPTURE_TRANSIENT',
    `the page could not be copied right now (${messageOf(outcome.error)}); try again in a moment`,
    true,
  )
}

export class NativeBrowserHost {
  private binding: HostBinding | null = null
  private readonly hostInstanceId = randomUUID()
  private inFlight = 0
  /**
   * Época de conexión al Engine. Sube cada vez que el Engine deja de estar
   * listo, de modo que un registro en vuelo de la instancia anterior no puede
   * instalarse como binding de la nueva.
   */
  private epoch = 0
  /** Un solo registro por época; las llamadas simultáneas lo comparten. */
  private registering: Promise<HostBinding | null> | null = null
  /**
   * Solicitudes vistas en esta época, por `request_id`.
   *
   * Una reentrega de la misma solicitud **no** se ejecuta otra vez: comparte
   * la ejecución en curso o devuelve el resultado conocido. El mismo id con
   * otra carga es un conflicto, no un duplicado.
   *
   * No sobrevive al binding: tras un reinicio no se puede prometer «una sola
   * vez», y el §5.4 dice justamente que un éxito no se reconstruye.
   */
  private readonly seen = new RequestLedger<ExecutionOutcome>()
  /** Transiciones User → Agent que ya retiraron físicamente la vista. */
  private readonly returningToAgent = new Map<string, symbol>()
  /** Una sola petición User → Agent por sesión; los duplicados la comparten. */
  private readonly returnToAgentInFlight = new Map<string, Promise<unknown>>()
  /** Quién usa cada contexto: el dueño o el agente por CDP (plan 0.4.0 #46). */
  private readonly owners = new Map<string, OwnerActivity>()
  /** Sesiones cuyo «el dueño lo toma» ya va camino del Engine. */
  private readonly claiming = new Set<string>()
  /** Lo pendiente de contar al Engine sobre el uso del dueño, por contexto. */
  private readonly ownerReports = new Map<
    string,
    { timer: ReturnType<typeof setTimeout> | null; active: boolean; lastAt: number }
  >()

  constructor(private readonly deps: NativeBrowserHostDeps) {}

  diagnostics(): { inFlight: number; requestLedger: number } {
    return { inFlight: this.inFlight, requestLedger: this.seen.size }
  }

  get registered(): boolean {
    return this.binding !== null
  }

  /** El binding actual, para distinguir «sigue el de antes» de «hay uno nuevo». */
  get bindingId(): string | null {
    return this.binding?.binding_id ?? null
  }

  /**
   * El Engine dejó de estar listo: se pierde el binding.
   *
   * Antes esto no existía, y `registered` era simplemente `binding !== null`.
   * Reiniciar el Engine sin cerrar la ventana dejaba ese booleano en `true`,
   * así que **la instancia nueva no se registraba nunca** y los contextos
   * seguían apuntando a una que ya no estaba. Un test que sólo mirase ese
   * booleano tampoco lo habría detectado.
   */
  onEngineLost(reason: string): void {
    const hadBinding = this.binding !== null || this.registering !== null
    const reset = this.deps.registry.resetForEngineLoss()
    this.returningToAgent.clear()
    this.returnToAgentInFlight.clear()
    if (reset.manualControlRevoked) this.deps.focusTrustedRenderer?.()
    if (!hadBinding) return
    this.epoch += 1
    this.binding = null
    this.registering = null
    // Lo recordado pertenece a la época que se va: tras un reinicio no se
    // puede prometer «una sola vez», y un éxito no se reconstruye (§5.4).
    this.seen.clear()
    // Y los contextos vivos olvidan de qué instancia del Engine eran. Sin
    // esto, el Engine nuevo acuña otro `context_id`, deja de coincidir con el
    // recordado y **la vista viva queda inalcanzable**: cada herramienta
    // recibe `TARGET_NOT_FOUND` sobre una página que está ahí delante.
    // Los contextos siguen existiendo como vistas, pero ya no tienen
    // autoridad: su próxima solicitud llegará con un binding que el Engine
    // nuevo no reconoce, y se rechaza antes de tocar la página.
    this.deps.onError?.(`the browser host binding was revoked: ${reason}`)
  }

  /** `host.browser.register`: se llama cuando el Engine queda listo. */
  register(): Promise<HostBinding | null> {
    if (this.binding !== null) return Promise.resolve(this.binding)
    if (this.registering) return this.registering

    const epoch = this.epoch
    const run = async (): Promise<HostBinding | null> => {
      try {
        const reply = (await this.deps.request('host.browser.register', {
          host_instance_id: this.hostInstanceId,
          capabilities: [...HOST_CAPABILITIES],
        })) as HostBinding
        if (epoch !== this.epoch) {
          // El Engine se cayó mientras se registraba: esta respuesta es de la
          // instancia anterior y no puede instalarse sobre la actual.
          return null
        }
        this.binding = reply
        return reply
      } catch (error) {
        // Un Engine sin la extensión no es un fallo del host: se queda sin
        // browser nativo y la UI usará el visor de capturas (§5.2).
        this.deps.onError?.('the engine did not accept the browser host binding', error)
        if (epoch === this.epoch) this.binding = null
        return null
      }
    }

    this.registering = run().finally(() => {
      if (epoch === this.epoch) this.registering = null
    })
    return this.registering
  }

  async unregister(): Promise<void> {
    const binding = this.binding
    this.binding = null
    this.registering = null
    this.epoch += 1
    if (!binding) return
    try {
      await this.deps.request('host.browser.unregister', { binding_id: binding.binding_id })
    } catch {
      // Si el Engine ya no está, el binding se fue con él.
    }
  }

  /**
   * Intercepta un evento del Engine.
   *
   * Devuelve `true` cuando lo ha consumido, para que quien llama **no** lo
   * reenvíe al renderer.
   */
  /**
   * Aplica una transición de control **ya confirmada** por el Engine (§7).
   *
   * Llega por evento porque el Engine la resuelve en un worker: cerrar la
   * admisión es inmediato, pero esperar a las mutaciones admitidas no puede
   * ocurrir en su loop de stdio. Main no habilita ni bloquea input hasta
   * recibir esto, que es justo el orden que pide el documento: «solo después
   * main habilita input manual».
   */
  applyControl(sessionId: string, state: string): void {
    const context = this.deps.registry.contextForSession(sessionId)
    if (!context) return
    if (state === 'user') {
      this.returningToAgent.delete(sessionId)
      this.deps.registry.setControl(context, 'user')
      // El navegador es del dueño: el cursor del agente se va.
      context.cursor?.hide()
      return
    }
    if (state === 'agent') {
      this.returningToAgent.delete(sessionId)
      this.deps.registry.setControl(context, 'agent')
      this.deps.focusTrustedRenderer?.()
      return
    }
    // `uncertain`: no se pudo garantizar exclusión, así que el control sigue
    // siendo del agente y **no** se habilita la entrada manual.
  }

  /**
   * Devuelve el control al agente sin abrir una ventana de doble autoridad.
   *
   * La vista remota se retira y pierde el foco **antes** de que el Engine
   * vuelva a admitir mutaciones. Si la petición falla mientras sigue vivo el
   * mismo binding, se restaura la presentación manual anterior. Una pérdida
   * del Engine invalida el permiso y nunca hace rollback a `user`.
   */
  setControl(
    sessionId: string,
    owner: 'agent' | 'user',
    expectedRevision?: number,
    automatic?: boolean,
  ): Promise<unknown> {
    if (owner === 'user') {
      return this.deps.request('browser.control.set', {
        session_id: sessionId,
        owner,
        ...(expectedRevision === undefined ? {} : { expected_revision: expectedRevision }),
        ...(automatic ? { automatic: true } : {}),
      })
    }

    const params = {
      session_id: sessionId,
      owner: 'agent' as const,
      ...(expectedRevision === undefined ? {} : { expected_revision: expectedRevision }),
    }

    // El renderer puede producir dos llamadas antes de recibir la primera
    // respuesta. La primera ya retiró físicamente la vista, por lo que mirar
    // sólo `context.control` haría que la segunda pareciera una transición
    // nueva. Ambas deben compartir exactamente la misma operación del Engine.
    const existing = this.returnToAgentInFlight.get(sessionId)
    if (existing) return existing

    const run = this.returnControlToAgent(sessionId, params).finally(() => {
      if (this.returnToAgentInFlight.get(sessionId) === run) {
        this.returnToAgentInFlight.delete(sessionId)
      }
    })
    this.returnToAgentInFlight.set(sessionId, run)
    return run
  }

  private async returnControlToAgent(
    sessionId: string,
    params: {
      session_id: string
      owner: 'agent'
      expected_revision?: number
    },
  ): Promise<unknown> {

    const context = this.deps.registry.contextForSession(sessionId)
    if (!context || context.control !== 'user') {
      // Una transición posterior, ya terminada la anterior, puede confirmar
      // de nuevo el estado del Engine sin reabrir la presentación nativa.
      this.returningToAgent.delete(sessionId)
      this.deps.focusTrustedRenderer?.()
      return this.deps.request('browser.control.set', params)
    }

    const token = Symbol(sessionId)
    const bindingId = this.binding?.binding_id ?? null
    this.returningToAgent.set(sessionId, token)
    this.deps.registry.setControl(context, 'agent')
    this.deps.focusTrustedRenderer?.()

    try {
      return await this.deps.request('browser.control.set', params)
    } catch (error) {
      const sameTransition = this.returningToAgent.get(sessionId) === token
      const sameBinding = bindingId !== null && this.binding?.binding_id === bindingId
      const sameContext = this.deps.registry.contextForSession(sessionId) === context
      if (sameTransition && sameBinding && sameContext) {
        this.deps.registry.setControl(context, 'user')
      }
      throw error
    } finally {
      if (this.returningToAgent.get(sessionId) === token) {
        this.returningToAgent.delete(sessionId)
      }
    }
  }

  /** El cursor visible del agente en este contexto (#46). */
  private cursorOf(context: ContextEntry): AgentCursor {
    if (!(context.cursor instanceof AgentCursor)) {
      context.cursor = new AgentCursor(context, reducedMotion)
    }
    return context.cursor as AgentCursor
  }

  private ownerOf(contextId: string): OwnerActivity {
    let tracker = this.owners.get(contextId)
    if (!tracker) {
      tracker = new OwnerActivity()
      this.owners.set(contextId, tracker)
    }
    return tracker
  }

  /**
   * ¿Puede ser del agente una tecla que llega ahora? Sus órdenes `Input.*`
   * pasan por el mismo `before-input-event` que las del dueño, así que un
   * Ctrl+W que despacha el agente no puede cerrar la pestaña como atajo.
   */
  agentInputActive(contextId: string): boolean {
    return this.ownerOf(contextId).agentActive()
  }

  /**
   * Entrada en una página: si es el dueño usándola, el navegador es suyo
   * (plan 0.4.0 #46). Sin botones: lo toma con solo usarlo, y el Engine se
   * lo devuelve al agente cuando lleva un rato sin tocarlo.
   */
  ownerInput(context: ContextEntry, entry: TargetEntry, kind: OwnerInputKind): boolean {
    if (kind === 'blur') {
      // No es uso: solo puede soltar un campo a medio rellenar, y solo si el
      // foco se fue a otra parte de Rinari. Cambiar de aplicación también
      // quita el foco a la página, pero el campo sigue a medias.
      if (this.deps.windowFocused && !this.deps.windowFocused()) return false
      this.reportOwner(context, entry, false)
      return false
    }
    if (!this.ownerOf(context.contextId).observe(kind)) return false
    const sessionId = context.sessionId
    if (context.control !== 'user' && !this.claiming.has(sessionId) && this.binding) {
      this.claiming.add(sessionId)
      void this.setControl(sessionId, 'user')
        .catch((error) => this.deps.onError?.('the owner could not take the browser', error))
        .finally(() => this.claiming.delete(sessionId))
    }
    this.reportOwner(context, entry, true)
    return true
  }

  /**
   * Le cuenta al Engine que el dueño sigue, y si el foco está en algo que el
   * agente no debe interrumpir (una contraseña, un campo a medio rellenar).
   * Agrupado: como mucho uno cada `OWNER_REPORT_MS`.
   */
  private reportOwner(context: ContextEntry, entry: TargetEntry, active: boolean): void {
    let state = this.ownerReports.get(context.contextId)
    if (!state) {
      state = { timer: null, active: false, lastAt: 0 }
      this.ownerReports.set(context.contextId, state)
    }
    if (active) state.active = true
    if (state.timer) return
    const report = state
    const wait = Math.max(60, OWNER_REPORT_MS - (Date.now() - report.lastAt))
    report.timer = setTimeout(() => {
      report.timer = null
      const wasActive = report.active
      report.active = false
      report.lastAt = Date.now()
      // La pestaña pudo cerrarse mientras tanto: entonces su vista ya no
      // tiene webContents, y un temporizador que lanza en main abre el
      // diálogo de error del proceso principal.
      const contents = entry.view?.webContents
      const probe = !contents || contents.isDestroyed()
        ? Promise.resolve(false)
        : contents
            .executeJavaScriptInIsolatedWorld(OWNER_WORLD, [{ code: HOLD_PROBE }])
            .then(Boolean, () => false)
      void probe.then((hold) => {
        // `release`: el foco salió sin que el dueño hiciera nada nuevo, así
        // que no cuenta como uso.
        const detail = hold ? 'hold' : wasActive ? 'free' : 'release'
        this.notify('owner-activity', context.contextId, entry.targetId, detail)
      })
    }, wait)
  }

  /** Captura acotada del target activo para el modo seguro del agente. */
  async preview(sessionId: string): Promise<{
    target_id: string
    url: string
    image: string
    width: number
    height: number
  } | null> {
    const context = this.deps.registry.contextForSession(sessionId)
    if (!context || context.control !== 'agent') return null
    const entry = this.deps.registry.target(context.contextId, null)
    if (!entry || entry.view.webContents.isDestroyed() || !this.deps.registry.isComposited(context)) {
      return null
    }
    const image = await entry.view.webContents.capturePage()
    if (image.isEmpty()) return null
    const size = image.getSize()
    const preview = size.width > 1280 ? image.resize({ width: 1280, quality: 'good' }) : image
    const png = preview.toPNG()
    if (png.length === 0 || encodedPngBytes(png.length) > MAX_REPLY_BYTES) return null
    const dimensions = preview.getSize()
    return {
      target_id: entry.targetId,
      url: entry.view.webContents.getURL(),
      image: `data:image/png;base64,${png.toString('base64')}`,
      width: dimensions.width,
      height: dimensions.height,
    }
  }

  handleEngineEvent(event: unknown): boolean {
    // Se decide por namespace, no por validez: un frame del canal privado se
    // consume siempre, esté bien formado o no. Devolver `false` por un payload
    // roto lo mandaba al renderer como evento de conversación.
    if (!isHostChannelEvent(event)) return false
    const request = hostRequestOf(event)
    if (!request) {
      // Se diagnostica sin volcar params, binding ni expression.
      const name = (event as { event?: unknown }).event
      this.deps.onError?.(`a malformed frame arrived on the private browser channel: ${String(name)}`)
      return true
    }
    void this.execute(request)
    return true
  }

  /**
   * Empuja al Engine la lista de pestañas y cuál está visible.
   *
   * Es un push y no una consulta porque `browser.context.get` se despacha en
   * el loop de stdio del Engine: preguntarle al host desde ahí sería un
   * bloqueo permanente (§5.4). El Engine cachea lo último que llegó y contesta
   * en local.
   */
  /**
   * Recuerda el id que el Engine le dio al contexto al prepararlo. Es el
   * mismo que `run` aprende de la primera operación; si ya se conoce otro,
   * manda el conocido (no se reasigna un contexto a otra identidad).
   */
  adoptEngineContext(context: ContextEntry, engineContextId: unknown): void {
    if (context.engineContextId !== null) return
    if (typeof engineContextId !== 'string' || !engineContextId) return
    context.engineContextId = engineContextId
  }

  publishTargets(contextId: string): Promise<void> {
    const binding = this.binding
    const context = this.deps.registry.context(contextId)
    if (!binding || !context?.engineContextId) return Promise.resolve()
    // La UI también tiene que enterarse. Antes sólo se refrescaba tras una
    // acción del usuario, así que cuando navegaba el **agente** la toolbar se
    // quedaba con el estado del montaje: página viva y cabecera diciendo
    // «desconectado».
    //
    // Se avisa **después** de que el Engine tenga la lista: la UI relee
    // `browser.context.get`, y el Engine responde con lo último que le llegó.
    // Avisar antes hacía que leyera la foto vieja (sin pestañas: «Preparando
    // el navegador…») y se quedara así hasta cambiar de pestaña.
    const sessionId = context.sessionId
    return this.deps
      .request('host.browser.event', {
        binding_id: binding.binding_id,
        engine_instance_id: binding.engine_instance_id,
        kind: 'targets',
        context_id: context.engineContextId,
        targets: this.deps.registry.describeTargets(context),
        active_target_id: context.activeTargetId,
      })
      .then(
        () => undefined,
        () => {
          // Que el Engine no reciba la lista no puede tumbar la operación.
        },
      )
      .finally(() => this.deps.onContextChanged?.(sessionId))
  }

  /**
   * Avisa al Engine de un cambio observado en un contexto (§5.2).
   *
   * Viaja el `context_id` **del Engine**, no el id local de main. Los dos
   * lados acuñan el suyo, así que mandar el propio hacía que el Engine no
   * reconociera el contexto y no pudiera acotar el daño a esa sesión.
   */
  notify(kind: string, contextId: string, targetId?: string, detail?: unknown): void {
    const binding = this.binding
    if (!binding) return
    const context = this.deps.registry.context(contextId)
    const engineContextId = context?.engineContextId
    if (!engineContextId) {
      // Aún no ha llegado ninguna solicitud para este contexto, así que el
      // Engine no tiene nada en vuelo contra él y no hay qué invalidar.
      return
    }
    void this.deps
      .request('host.browser.event', {
        binding_id: binding.binding_id,
        engine_instance_id: binding.engine_instance_id,
        kind,
        context_id: engineContextId,
        target_id: targetId ?? null,
        detail: detail === undefined ? null : String(detail),
      })
      .catch(() => {
        // Informar de una pérdida de control no puede provocar otra.
      })
  }

  private async execute(request: HostRequest): Promise<void> {
    const binding = this.binding
    if (!binding || request.binding_id !== binding.binding_id) {
      // Una solicitud de un binding que ya no es el nuestro no se ejecuta.
      // Tampoco se contesta: el Engine la habrá invalidado ya.
      return
    }
    if (request.engine_instance_id !== binding.engine_instance_id) return

    const outcome = await this.executeOnce(request)

    // La respuesta replica la correlación (§5.3). Si el binding cambió
    // mientras se ejecutaba, el Engine la rechazará: es lo correcto, porque su
    // solicitud ya no existe.
    try {
      await this.deps.request('host.browser.reply', {
        request_id: request.request_id,
        binding_id: request.binding_id,
        engine_instance_id: request.engine_instance_id,
        ...(outcome.failure
          ? {
              error: {
                code: outcome.failure.code,
                message: outcome.failure.message,
                retryable: outcome.failure.retryable,
              },
            }
          : { result: outcome.result ?? {} }),
      })
    } catch (error) {
      this.deps.onError?.('the reply to a browser operation could not be delivered', error)
    }
  }

  /**
   * Ejecuta una solicitud **una sola vez** por `request_id` y época.
   *
   * Una reentrega comparte la ejecución en curso o su resultado conocido en
   * vez de volver a pulsar el botón. El mismo id con otra carga no es un
   * duplicado sino un conflicto, y se rechaza sin ejecutar nada.
   */
  private executeOnce(request: HostRequest): Promise<ExecutionOutcome> {
    const shared = this.seen.remember(request.request_id, fingerprintOf(request), () =>
      this.runGuarded(request),
    )
    if (shared) return shared
    return Promise.resolve({
      failure: new OperationError(
        'CONFLICT',
        'this request id was already used for a different operation',
      ),
    })
  }

  private async runGuarded(request: HostRequest): Promise<ExecutionOutcome> {
    if (this.inFlight >= MAX_CONCURRENT) {
      return {
        failure: new OperationError(
          'RESOURCE_EXHAUSTED',
          `the desktop host is already running ${MAX_CONCURRENT} browser operations`,
          true,
        ),
      }
    }
    this.inFlight += 1
    try {
      return { result: await this.run(request) }
    } catch (error) {
      return {
        failure:
          error instanceof OperationError
            ? error
            : new OperationError('BROWSER_PROTOCOL', messageOf(error)),
      }
    } finally {
      this.inFlight -= 1
    }
  }

  private async run(request: HostRequest): Promise<Record<string, unknown>> {
    const { registry } = this.deps

    // La operación se valida **antes** de tocar la registry. Resolver el
    // contexto primero convertía una solicitud desconocida u obsoleta en la
    // creación de un contexto, que es un efecto que sólo puede tener la
    // operación de creación autorizada (§5.3).
    if (resolveOperation(request.operation).kind === 'unsupported') {
      throw new OperationError(
        'BROWSER_UNSUPPORTED',
        `${request.operation} is not an operation this host implements`,
      )
    }

    // El contexto lo resuelve **la sesión**, no el `context_id` que venga: un
    // id de otra sesión no puede alcanzar esta vista (§5.3). El id del Engine
    // se recuerda la primera vez y después tiene que coincidir.
    const context = registry.ensureContext(request.session_id)
    if (context.engineContextId === null) {
      context.engineContextId = request.context_id
      context.generation = request.generation
    } else if (context.engineContextId !== request.context_id) {
      throw new OperationError(
        'TARGET_NOT_FOUND',
        'the browser context does not belong to this session',
      )
    } else if (request.generation < context.generation) {
      // Una solicitud de una generación anterior describe un contexto que ya
      // no existe; ejecutarla tocaría la página equivocada.
      throw new OperationError(
        'TARGET_NOT_FOUND',
        `this request belongs to generation ${request.generation}, ` +
          `the context is at ${context.generation}`,
      )
    } else if (request.generation > context.generation) {
      context.generation = request.generation
    }

    switch (request.operation) {
      case 'page.screenshot': {
        // Por `capturePage` y no por CDP: `Page.captureScreenshot` se queda
        // colgado si la vista no está compuesta en pantalla, y una captura
        // tiene que seguir funcionando con el panel oculto o sin abrir (§8.3).
        const entry = registry.target(context.contextId, request.target_id)
        if (!entry || entry.view.webContents.isDestroyed()) {
          throw missingTarget(context, request.target_id)
        }
        // Se comprueba **antes** de pedirla. Con el contenedor a cero,
        // `capturePage` bloquea el proceso principal entero y ni un plazo en
        // JavaScript lo rescataría: sus temporizadores tampoco corren.
        if (!registry.isComposited(context)) {
          throw new OperationError(
            'CAPTURE_EMPTY',
            'this context is not being composited, so there is nothing to capture yet',
          )
        }
        // Con la página en pantalla, por CDP: codifica en el proceso de la
        // página y no en el principal, que es el que pinta la app (#46). Una
        // captura grande por `capturePage` frenaba la ventana entera.
        const live = await this.captureByCdp(context, entry)
        if (live) return { data: live }
        const image = await capturePageRetrying(entry.view.webContents)
        const png = image.toPNG()
        // Una captura vacía no es una captura. `capturePage` resuelve tan
        // contento con cero bytes cuando la vista no llegó a componerse, y
        // devolver eso como éxito es peor que fallar: quien mira el resultado
        // cree que tiene la página. Se dice qué pasó y con qué tamaño, porque
        // un viewport a cero es la señal de que nadie presentó esa vista.
        if (png.length === 0 || image.isEmpty()) {
          const { width, height } = image.getSize()
          throw new OperationError(
            'CAPTURE_EMPTY',
            `the capture came back empty (${width}×${height}): this page has never been composited`,
          )
        }
        if (encodedPngBytes(png.length) > MAX_REPLY_BYTES) {
          throw new OperationError(
            'RESOURCE_EXHAUSTED',
            `the screenshot would exceed the ${MAX_REPLY_BYTES}-byte broker reply limit`,
          )
        }
        // Misma forma que devolvía CDP, para que el manager no cambie.
        return { data: png.toString('base64') }
      }

      case 'page.consoleEvents':
      case 'page.networkEvents': {
        // Observación bufferizada por el host: aquí no hay `CdpSession` de la
        // que drenar. Devuelve los eventos crudos ya filtrados por la
        // allowlist, y el Engine les da la misma forma que al backend externo
        // para que la herramienta no note de dónde vinieron.
        const entry = registry.target(context.contextId, request.target_id)
        if (!entry || entry.view.webContents.isDestroyed()) {
          throw missingTarget(context, request.target_id)
        }
        await registry.attach(entry)
        const limit = Number(request.params.limit)
        const kind = request.operation === 'page.consoleEvents' ? 'console' : 'network'
        return {
          events: registry.drainObserved(
            entry,
            kind,
            Number.isInteger(limit) && limit > 0 ? Math.min(limit, 1_000) : 100,
          ),
        }
      }

      case 'page.evaluateOnNode': {
        // Lo que se pide sobre un elemento de la captura corre en **ese** nodo
        // y no en uno que se le parezca. Viaja su `backendNodeId`; el
        // `objectId`, un handle a la página, se resuelve y se suelta aquí.
        const { backendNodeId, functionDeclaration } = request.params
        if (!Number.isInteger(backendNodeId) || typeof functionDeclaration !== 'string') {
          throw new OperationError('INVALID_ARGUMENT', 'a function on a node needs both')
        }
        const entry = registry.target(context.contextId, request.target_id)
        if (!entry || entry.view.webContents.isDestroyed()) {
          throw missingTarget(context, request.target_id)
        }
        await registry.attach(entry)
        const debug = entry.view.webContents.debugger
        await debug.sendCommand('DOM.enable', {})
        const found = (await debug
          .sendCommand('DOM.resolveNode', { backendNodeId })
          .catch((error: unknown) => {
            if (debug.isAttached()) return null // esa página ya no lo tiene
            throw new OperationError('BROWSER_DISCONNECTED', messageOf(error))
          })) as { object?: { objectId?: string } } | null
        const objectId = found?.object?.objectId
        if (typeof objectId !== 'string') {
          throw new OperationError(
            'TARGET_NOT_FOUND',
            'the element is no longer on the page: take a fresh snapshot',
          )
        }
        try {
          return (await debug.sendCommand('Runtime.callFunctionOn', {
            objectId,
            functionDeclaration,
            returnByValue: true,
          })) as Record<string, unknown>
        } finally {
          void debug.sendCommand('Runtime.releaseObject', { objectId }).catch(() => {})
        }
      }

      case 'page.setFileInput': {
        const selector = request.params.selector
        const files = request.params.files
        if (typeof selector !== 'string' || selector === '') {
          throw new OperationError('INVALID_ARGUMENT', 'a file input needs a selector')
        }
        // Un fichero por ahora, y siempre una ruta. El sandbox lo resuelve el
        // Engine —es quien conoce las raíces de la sesión—, pero lo que llega
        // aquí se entrega a **contenido remoto**, así que el host comprueba
        // por su cuenta que sea una ruta absoluta a un fichero normal que
        // existe: un directorio o una ruta relativa no se pasan a la página.
        if (!Array.isArray(files) || files.length !== 1 || typeof files[0] !== 'string') {
          throw new OperationError('INVALID_ARGUMENT', 'exactly one file path is expected')
        }
        const requestedPath = files[0]
        if (!isAbsolute(requestedPath)) {
          throw new OperationError('INVALID_ARGUMENT', 'the file path has to be absolute')
        }
        const verified = await verifyUploadFile(requestedPath, request.params.provenance)
        if (!verified.ok) {
          throw new OperationError('UPLOAD_CHANGED', verified.reason)
        }
        const filePath = verified.path

        const entry = registry.target(context.contextId, request.target_id)
        if (!entry || entry.view.webContents.isDestroyed()) {
          throw missingTarget(context, request.target_id)
        }
        await registry.attach(entry)
        const debug = entry.view.webContents.debugger
        // El elemento se resuelve aquí y no en el Engine: así no viaja ningún
        // `objectId` por el broker, que sería un handle a un nodo de la página
        // con vida propia al otro lado.
        const found = (await debug.sendCommand('Runtime.evaluate', {
          expression: `document.querySelector(${JSON.stringify(selector)})`,
        })) as { result?: { objectId?: string }; exceptionDetails?: unknown }
        if (found.exceptionDetails) {
          throw new OperationError('JS_ERROR', 'the selector could not be evaluated on this page')
        }
        const objectId = found.result?.objectId
        if (typeof objectId !== 'string') {
          throw new OperationError('TARGET_NOT_FOUND', 'no element matches that selector')
        }
        await debug.sendCommand('DOM.enable', {})
        await debug.sendCommand('DOM.setFileInputFiles', { files: [filePath], objectId })
        return { selector, files: [filePath] }
      }

      case 'context.beginDownload': {
        const directory = request.params.downloadPath
        if (typeof directory !== 'string' || directory === '') {
          throw new OperationError('INVALID_ARGUMENT', 'downloads need a destination directory')
        }
        try {
          return registry.beginDownload(context, directory)
        } catch (error) {
          throw new OperationError(
            'INVALID_ARGUMENT',
            error instanceof Error ? error.message : String(error),
          )
        }
      }

      case 'context.cookies':
        return { cookies: await registry.cookies(context) }

      case 'context.setCookie': {
        const name = request.params.name
        const value = request.params.value
        if (typeof name !== 'string' || !name || typeof value !== 'string') {
          throw new OperationError('INVALID_ARGUMENT', 'a cookie needs a name and a value')
        }
        const url = request.params.url
        try {
          await registry.setCookie(context, {
            name,
            value,
            url: typeof url === 'string' ? url : undefined,
          })
        } catch (error) {
          throw new OperationError('INVALID_ARGUMENT', messageOf(error))
        }
        return { set: name }
      }

      case 'context.targets':
        return {
          targets: registry.describeTargets(context),
          active_target_id: context.activeTargetId,
        }

      case 'context.selectTarget': {
        const targetId = request.params.target_id
        if (typeof targetId !== 'string' || !registry.setActiveTarget(context, targetId)) {
          throw new OperationError('TARGET_NOT_FOUND', 'no such page in this context')
        }
        void this.publishTargets(context.contextId)
        return { active_target_id: targetId }
      }

      case 'context.newPage': {
        const url = String(request.params.url ?? 'about:blank')
        if (!isNavigableUrl(url)) {
          throw new OperationError('INVALID_ARGUMENT', `the desktop browser will not open ${url}`)
        }
        const entry = registry.createTarget(context)
        await entry.view.webContents.loadURL('about:blank')
        await registry.attach(entry)
        if (url === 'about:blank') {
          void this.publishTargets(context.contextId)
          return { target_id: entry.targetId, url }
        }
        // La pestaña ya existe aunque la carga falle: la app se entera igual
        // (y revela el panel). Sin esto, un fallo de carga dejaba el panel
        // cerrado con una página abierta detrás.
        try {
          await loadPage(entry.view.webContents, url)
        } finally {
          void this.publishTargets(context.contextId)
        }
        return { target_id: entry.targetId, url: entry.view.webContents.getURL() || url }
      }

      case 'context.closePage': {
        if (!request.target_id) {
          throw new OperationError('INVALID_ARGUMENT', 'closing a page needs its target')
        }
        const closed = registry.closeTarget(context, request.target_id)
        if (!closed) throw new OperationError('TARGET_NOT_FOUND', 'no such page in this context')
        void this.publishTargets(context.contextId)
        return { closed: request.target_id }
      }

      case 'context.setControl': {
        const owner = request.params.owner
        if (owner !== 'agent' && owner !== 'user') {
          throw new OperationError('INVALID_ARGUMENT', `unknown control owner: ${String(owner)}`)
        }
        // La barrera nativa se monta mientras manda el agente y se retira al
        // devolver el control (§7). Es la única de las opciones medidas que
        // deja pasar el input que el broker despacha por CDP.
        registry.setControl(context, owner)
        return { control: owner }
      }

      case 'context.setViewport': {
        const width = request.params.width
        if (width !== null && (typeof width !== 'number' || !Number.isInteger(width) || width < 320 || width > 2560)) {
          throw new OperationError('INVALID_ARGUMENT', 'the page width must be 320–2560 pixels, or null to fit the panel')
        }
        registry.setViewportWidth(context, width)
        // La barra relee el contexto y el selector enseña el ancho elegido.
        void this.publishTargets(context.contextId)
        return { width }
      }

      case 'context.close':
        registry.disposeContext(context.contextId)
        return { closed: true }

      default:
        return await this.runPageOperation(request, context)
    }
  }

  /**
   * Captura por CDP de una página que se ve en pantalla, o `null`.
   *
   * Solo entonces: `Page.captureScreenshot` se queda colgado sobre una vista
   * que no está compuesta en pantalla (§8.3). Con plazo, y cualquier fallo
   * cae a `capturePage`, que sigue siendo la que vale con el panel cerrado.
   */
  private async captureByCdp(context: ContextEntry, entry: TargetEntry): Promise<string | null> {
    if (!context.geometry?.visible || context.presentedTarget !== entry.targetId) return null
    try {
      await this.deps.registry.attach(entry)
      let timer: ReturnType<typeof setTimeout> | undefined
      const shot = (await Promise.race([
        entry.view.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png' }),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), CDP_CAPTURE_MS)
        }),
      ]).finally(() => clearTimeout(timer))) as { data?: unknown } | null
      const data = typeof shot?.data === 'string' ? shot.data : ''
      if (!data || encodedPngBytes(Math.ceil((data.length * 3) / 4)) > MAX_REPLY_BYTES) return null
      return data
    } catch {
      return null
    }
  }

  private async runPageOperation(
    request: HostRequest,
    context: ContextEntry,
  ): Promise<Record<string, unknown>> {
    const resolved = resolveOperation(request.operation)
    if (resolved.kind !== 'page') {
      throw new OperationError(
        'BROWSER_UNSUPPORTED',
        `${request.operation} is not an operation this host implements`,
      )
    }
    const method = resolved.method

    const entry = this.deps.registry.target(context.contextId, request.target_id)
    if (!entry || entry.view.webContents.isDestroyed()) {
      throw new OperationError('TARGET_NOT_FOUND', 'the page is gone or never existed here')
    }

    // La navegación se valida antes de tocar el target: el §9 pide cerrar el
    // esquema interno de la aplicación y los del sistema.
    if (request.operation === 'page.navigate') {
      const url = String(request.params.url ?? '')
      if (!isNavigableUrl(url)) {
        throw new OperationError('INVALID_ARGUMENT', `the desktop browser will not navigate to ${url}`)
      }
    }

    await this.deps.registry.attach(entry)
    // Lo que el agente teclea o pulsa pasa por el mismo camino que lo del
    // dueño; mientras está en vuelo no cuenta como suyo (#46).
    const agentInput = method.startsWith('Input.')
    const owner = this.ownerOf(context.contextId)
    // El cursor del agente llega antes de que caiga el clic (#46).
    const pointer = agentInput ? pointerOf(method, request.params) : null
    if (pointer?.travel) await this.cursorOf(context).moveTo(pointer.at)
    if (agentInput) owner.beginAgentInput()
    try {
      const value = await entry.view.webContents.debugger.sendCommand(method, request.params)
      if (pointer?.released) this.cursorOf(context).clicked(pointer.at)
      if (agentInput && !pointer) this.cursorOf(context).typing()
      // Navegar cambia la URL y el título que la toolbar enseña; sin esto la
      // UI se quedaría con la foto anterior hasta el siguiente cambio de
      // pestaña.
      if (request.operation === 'page.navigate') void this.publishTargets(context.contextId)
      return (value ?? {}) as Record<string, unknown>
    } catch (error) {
      const text = messageOf(error)
      // Un debugger desenganchado es pérdida de control, no un fallo del
      // comando: se distingue para que el Engine no reintente una mutación.
      if (/not attached|detached/i.test(text)) {
        throw new OperationError('BROWSER_DISCONNECTED', text)
      }
      throw new OperationError('BROWSER_PROTOCOL', text)
    } finally {
      if (agentInput) owner.endAgentInput()
    }
  }

}

/** Movimiento reducido del sistema, o forzado (lo usa la batería con `RINARI_UI_REDUCED_MOTION`). */
function reducedMotion(): boolean {
  if (app.commandLine.hasSwitch('force-prefers-reduced-motion')) return true
  try {
    return systemPreferences.getAnimationSettings().prefersReducedMotion
  } catch {
    return false
  }
}

/** Dónde actúa una orden de ratón del agente, o `null` si es de teclado. */
function pointerOf(
  method: string,
  params: Record<string, unknown>,
): { at: Point; travel: boolean; released: boolean } | null {
  if (method !== 'Input.dispatchMouseEvent') return null
  const x = Number(params.x)
  const y = Number(params.y)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const type = String(params.type ?? '')
  return {
    at: { x, y },
    travel: type === 'mouseMoved' || type === 'mousePressed',
    released: type === 'mouseReleased',
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
