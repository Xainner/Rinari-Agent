/**
 * Capa global de títulos: cualquier elemento con `title` muestra su texto con
 * el tooltip de la app (`.r-tip`) en lugar del recuadro blanco del sistema,
 * sin tocar los cientos de `title` de la interfaz.
 *
 * El tooltip nativo solo se calla quitando el atributo. Mientras el puntero
 * (o el foco de teclado) está sobre el elemento, su `title` se guarda en
 * `data-r-title` y vuelve al salir. En ese rato el elemento conserva lo que
 * oía un lector de pantalla: si el `title` era su único nombre, lo lleva como
 * `aria-label`; si tenía nombre propio, el `title` sigue como descripción
 * (`aria-describedby` hacia una copia oculta). Si la página cambia o quita el
 * `title` mientras está guardado, se respeta: al salir queda lo que la página
 * dejó.
 *
 * Una ventana demasiado pequeña para el tooltip (el orbe plegado) se queda con
 * el del sistema, que puede salirse de ella.
 */

/** Espera antes de mostrar el tooltip al pasar el ratón. */
export const TITLE_TIP_DELAY_MS = 450
/** Tras cerrarse uno, el siguiente sale sin espera durante este rato (como Radix). */
export const TITLE_TIP_SKIP_MS = 300
/** Dónde vive el `title` mientras el tooltip propio lo sustituye. */
export const TITLE_STASH_ATTR = 'data-r-title'

const GAP = 6
const MARGIN = 8
/** Un elemento más grande que esto (una fila, un área de texto) pone el tooltip junto al puntero. */
const LARGE_ANCHOR = { width: 360, height: 48 }
/** Salida de `.r-tip[data-state=closed]` (90 ms) con margen; no depende de `animationend`. */
const EXIT_MS = 140
/** Su `title` es el nombre del marco o del objeto: el sistema nunca lo muestra como tooltip. */
const NO_TIP_TAGS = new Set(['IFRAME', 'FRAME', 'OBJECT', 'EMBED', 'WEBVIEW'])
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS'])

export type TitleTipSide = 'top' | 'bottom' | 'right' | 'left'
export interface TitleTipRect {
  left: number
  top: number
  right: number
  bottom: number
}
export interface TitleTipPlacement {
  left: number
  top: number
  side: TitleTipSide
}

/**
 * Coloca un tooltip de `tip` junto a `anchor` sin salirse de `viewport`:
 * arriba, si no cabe abajo, y en ventanas bajas a un lado. `null` si no cabe
 * en ningún lado.
 */
export function placeTitleTip(
  anchor: TitleTipRect,
  tip: { width: number; height: number },
  viewport: { width: number; height: number },
): TitleTipPlacement | null {
  const clamp = (value: number, min: number, max: number) => Math.round(Math.min(Math.max(value, min), max))
  if (tip.width <= viewport.width - 2 * MARGIN) {
    const left = clamp((anchor.left + anchor.right) / 2 - tip.width / 2, MARGIN, viewport.width - MARGIN - tip.width)
    const above = anchor.top - GAP - tip.height
    if (above >= MARGIN) return { side: 'top', left, top: Math.round(above) }
    const below = anchor.bottom + GAP
    if (below + tip.height <= viewport.height - MARGIN) return { side: 'bottom', left, top: Math.round(below) }
  }
  if (tip.height <= viewport.height - 2 * MARGIN) {
    const top = clamp((anchor.top + anchor.bottom) / 2 - tip.height / 2, MARGIN, viewport.height - MARGIN - tip.height)
    const right = anchor.right + GAP
    if (right + tip.width <= viewport.width - MARGIN) return { side: 'right', left: Math.round(right), top }
    const left = anchor.left - GAP - tip.width
    if (left >= MARGIN) return { side: 'left', left: Math.round(left), top }
  }
  return null
}

interface Stash {
  /** El `title` tal como lo tiene la página ahora. */
  title: string
  /** La página quitó el `title` mientras estaba guardado: al salir no se devuelve. */
  removed: boolean
  /** `aria-label` que puso la capa (el `title` era el único nombre). */
  label: string | null
  /** Copia oculta enlazada por `aria-describedby` (el `title` era la descripción). */
  description: HTMLElement | null
  /** Se interceptó `removeAttribute` de este elemento para enterarse de que la página quita el `title`. */
  patched: boolean
}

type Source = 'hover' | 'focus'
type OpenState = 'delayed-open' | 'instant-open'

export interface TitleTooltipsOptions {
  delayMs?: number
  skipMs?: number
}

export interface TitleTooltipsHandle {
  /** Con «Reducir animaciones», el tooltip aparece y se va sin animación. */
  setCalm(calm: boolean): void
  /** Quita la capa y devuelve cada `title` a su sitio. */
  dispose(): void
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()
const isElement = (node: unknown): node is Element => typeof node === 'object' && node !== null && (node as Node).nodeType === 1

/** Lo que un lector de pantalla usaría como nombre si no existiera el `title`, o `null`. */
function ownName(el: Element): string | null {
  const label = el.getAttribute('aria-label')
  if (label && label.trim()) return label
  const labelledby = el.getAttribute('aria-labelledby')
  if (labelledby && labelledby.trim()) {
    const text = labelledby
      .split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ')
    // Un aria-labelledby manda aunque apunte a algo vacío: no se le pone nombre encima.
    return text.trim() || labelledby
  }
  const labels = (el as HTMLInputElement).labels
  if (labels && labels.length > 0) {
    const text = Array.from(labels, (item) => item.textContent ?? '').join(' ')
    if (text.trim()) return text
  }
  const alt = el.getAttribute('alt')
  if (alt && alt.trim()) return alt
  if (el.tagName === 'INPUT') {
    // Un botón de formulario se nombra por su valor; los campos, por su etiqueta (ya vista) o el `title`.
    const input = el as HTMLInputElement
    return ['button', 'submit', 'reset'].includes(input.type) ? input.value || input.type : null
  }
  // Los campos no toman nombre de su contenido; el resto (botones, enlaces, filas) sí.
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return null
  return contentName(el)
}

/** El texto que da nombre a `el` desde su contenido, sin lo oculto (`aria-hidden`, `hidden`), o `null`. */
function contentName(el: Element): string | null {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      if (node.nodeType !== 1) return NodeFilter.FILTER_ACCEPT
      const child = node as HTMLElement
      return child.getAttribute('aria-hidden') === 'true' || child.hidden ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    },
  })
  const parts: string[] = []
  let length = 0
  for (let node = walker.nextNode(); node && length < 1000; node = walker.nextNode()) {
    let part: string | null = null
    if (node.nodeType === 3) part = node.nodeValue
    else {
      const child = node as Element
      part = child.getAttribute('aria-label') || (child.tagName === 'IMG' ? child.getAttribute('alt') : null)
    }
    if (part && part.trim()) {
      parts.push(part)
      length += part.length
    }
  }
  const text = parts.join(' ')
  return text.trim() ? text : null
}

function isTextEntry(el: Element): boolean {
  if (el.tagName === 'TEXTAREA') return true
  if ((el as HTMLElement).isContentEditable) return true
  if (el.tagName !== 'INPUT') return false
  const type = (el as HTMLInputElement).type
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(type)
}

/**
 * Instala la capa en `doc`. Una por ventana: la monta `TitleTooltips` cerca de
 * la raíz de cada página (ventana principal, orbe, manos).
 */
export function installTitleTooltips(doc: Document = document, options: TitleTooltipsOptions = {}): TitleTooltipsHandle {
  const view = doc.defaultView
  if (!view) return { setCalm: () => undefined, dispose: () => undefined }
  const win: Window & typeof globalThis = view
  const delayMs = options.delayMs ?? TITLE_TIP_DELAY_MS
  const skipMs = options.skipMs ?? TITLE_TIP_SKIP_MS
  const nativeRemove = win.Element.prototype.removeAttribute

  const makeTip = () => {
    const node = doc.createElement('div')
    node.className = 'r-tip r-title-tip'
    // El texto ya llega al lector de pantalla por el elemento (nombre o descripción): esta es solo la vista.
    node.setAttribute('aria-hidden', 'true')
    node.hidden = true
    return node
  }
  const tip = makeTip()
  tip.dataset.testid = 'title-tip'
  /** Gemelo invisible para medir si cabe antes de quitar el `title`, sin tocar el tooltip visible. */
  const probe = makeTip()
  probe.style.visibility = 'hidden'
  const descriptions = doc.createElement('div')
  descriptions.hidden = true
  descriptions.dataset.rTitleDescriptions = ''
  doc.body.append(tip, probe, descriptions)

  const stashes = new Map<Element, Stash>()
  let descriptionSeq = 0
  let calm = false

  let hoverTarget: Element | null = null
  let hoverAnchor: Element | null = null
  let hoverChain: Element[] = []
  let pointer: { x: number; y: number } | null = null

  let focusAnchor: Element | null = null

  let visible: { anchor: Element; source: Source; rect: string } | null = null
  let lastClosedAt = Number.NEGATIVE_INFINITY
  let armTimer: ReturnType<typeof setTimeout> | null = null
  let exitTimer: ReturnType<typeof setTimeout> | null = null
  let frame: number | null = null
  let recheckQueued = false
  let disposed = false

  const titleOf = (el: Element): string => {
    const stash = stashes.get(el)
    if (stash) return stash.removed ? '' : stash.title
    return el.getAttribute('title') ?? ''
  }
  const hasTip = (el: Element) => !NO_TIP_TAGS.has(el.tagName) && titleOf(el).trim() !== ''

  /** Elementos con título desde `node` hacia arriba; el primero es el que el sistema mostraría. */
  const chainFrom = (node: Element | null): Element[] => {
    const chain: Element[] = []
    for (let el = node; el; el = el.parentElement) {
      if (el === tip || el === probe) return []
      if (hasTip(el)) chain.push(el)
    }
    return chain
  }

  // ---- Guardar y devolver el `title` -------------------------------------

  const describe = (el: Element, stash: Stash) => {
    const name = ownName(el)
    if (name === null) {
      if (!el.hasAttribute('aria-label')) {
        el.setAttribute('aria-label', stash.title)
        stash.label = stash.title
      }
      return
    }
    if (normalize(name) === normalize(stash.title)) return
    const span = doc.createElement('span')
    span.id = `r-title-desc-${++descriptionSeq}`
    span.textContent = stash.title
    descriptions.append(span)
    const current = el.getAttribute('aria-describedby')
    el.setAttribute('aria-describedby', current && current.trim() ? `${current} ${span.id}` : span.id)
    stash.description = span
  }

  const undescribe = (el: Element, stash: Stash) => {
    if (stash.label !== null && el.getAttribute('aria-label') === stash.label) el.removeAttribute('aria-label')
    stash.label = null
    if (stash.description) {
      const id = stash.description.id
      stash.description.remove()
      stash.description = null
      const current = el.getAttribute('aria-describedby')
      if (current !== null) {
        const rest = current.split(/\s+/).filter((token) => token && token !== id)
        if (rest.length > 0) el.setAttribute('aria-describedby', rest.join(' '))
        else el.removeAttribute('aria-describedby')
      }
    }
  }

  const suppress = (el: Element) => {
    const stash: Stash = { title: el.getAttribute('title') ?? '', removed: false, label: null, description: null, patched: false }
    stashes.set(el, stash)
    el.setAttribute(TITLE_STASH_ATTR, stash.title)
    nativeRemove.call(el, 'title')
    describe(el, stash)
    // React quita un `title` con removeAttribute, que sobre un atributo ausente no deja rastro en un
    // MutationObserver: sin enterarse, al salir se devolvería un título que la página ya no tiene.
    if (!Object.prototype.hasOwnProperty.call(el, 'removeAttribute')) {
      Object.defineProperty(el, 'removeAttribute', {
        configurable: true,
        writable: true,
        value(this: Element, name: string) {
          if (String(name).toLowerCase() === 'title' && stashes.get(this) === stash) {
            stash.removed = true
            this.setAttribute(TITLE_STASH_ATTR, '')
            queueRecheck()
          }
          return nativeRemove.call(this, name)
        },
      })
      stash.patched = true
    }
  }

  const restore = (el: Element) => {
    const stash = stashes.get(el)
    if (!stash) return
    stashes.delete(el)
    if (stash.patched) delete (el as unknown as { removeAttribute?: unknown }).removeAttribute
    undescribe(el, stash)
    nativeRemove.call(el, TITLE_STASH_ATTR)
    if (!stash.removed && !el.hasAttribute('title')) el.setAttribute('title', stash.title)
  }

  /** La página volvió a poner un `title` en un elemento guardado: se adopta el texto nuevo. */
  const adopt = (el: Element, stash: Stash) => {
    const next = el.getAttribute('title') ?? ''
    nativeRemove.call(el, 'title')
    el.setAttribute(TITLE_STASH_ATTR, next)
    const changed = stash.removed || next !== stash.title
    stash.removed = false
    if (!changed) return
    undescribe(el, stash)
    stash.title = next
    if (next.trim()) describe(el, stash)
    if (visible?.anchor === el) {
      if (next.trim()) {
        tip.textContent = next
        position()
      } else hide(false)
    }
  }

  /** Deja guardados justo los títulos de lo que está bajo el puntero o con el foco. */
  const sync = () => {
    const wanted = new Set(hoverChain)
    if (focusAnchor) wanted.add(focusAnchor)
    for (const el of [...stashes.keys()]) if (!wanted.has(el)) restore(el)
    for (const el of wanted) if (!stashes.has(el)) suppress(el)
  }

  // ---- Mostrar, colocar y ocultar ----------------------------------------

  const viewport = () => ({ width: win.innerWidth, height: win.innerHeight })

  const referenceRect = (anchor: Element, source: Source): TitleTipRect => {
    const rect = anchor.getBoundingClientRect()
    if (source === 'hover' && pointer && (rect.width > LARGE_ANCHOR.width || rect.height > LARGE_ANCHOR.height)) {
      // El cursor mide unos 20 px: debajo de él, el tooltip no lo tapa.
      return { left: pointer.x, right: pointer.x, top: pointer.y - 4, bottom: pointer.y + 20 }
    }
    return rect
  }

  const placementFor = (node: HTMLElement, anchor: Element, source: Source) => {
    // Medido en la esquina: un `fixed` lejos del borde encoge su ancho para caber hasta él.
    node.style.left = '0px'
    node.style.top = '0px'
    const size = node.getBoundingClientRect()
    return placeTitleTip(referenceRect(anchor, source), { width: size.width, height: size.height }, viewport())
  }

  /** ¿Cabe el tooltip de `anchor` en esta ventana? Si no, se deja el del sistema. */
  const fits = (anchor: Element, source: Source) => {
    probe.textContent = titleOf(anchor)
    probe.hidden = false
    const placement = placementFor(probe, anchor, source)
    probe.hidden = true
    probe.textContent = ''
    return placement !== null
  }

  const rectKey = (anchor: Element) => {
    const rect = anchor.getBoundingClientRect()
    return `${rect.left},${rect.top},${rect.width},${rect.height}`
  }

  const position = (): boolean => {
    if (!visible) return false
    const placement = placementFor(tip, visible.anchor, visible.source)
    if (!placement) return false
    tip.style.left = `${placement.left}px`
    tip.style.top = `${placement.top}px`
    tip.dataset.side = placement.side
    return true
  }

  const track = () => {
    frame = null
    if (!visible) return
    if (!visible.anchor.isConnected) {
      // Se desmontó bajo el puntero (un clic que cierra algo): fuera el tooltip.
      const gone = visible.anchor
      hide(false)
      if (hoverAnchor === gone) setHover(null)
      if (focusAnchor === gone) clearFocus()
      return
    }
    const key = rectKey(visible.anchor)
    if (key !== visible.rect) {
      visible.rect = key
      if (!position()) hide(false)
    }
    if (visible) frame = win.requestAnimationFrame(track)
  }

  const clearArm = () => {
    if (armTimer !== null) win.clearTimeout(armTimer)
    armTimer = null
  }

  const show = (source: Source, state: OpenState) => {
    clearArm()
    const anchor = source === 'hover' ? hoverAnchor : focusAnchor
    if (!anchor || !anchor.isConnected || !stashes.has(anchor)) return
    const text = titleOf(anchor)
    if (!text.trim()) return
    if (visible?.anchor === anchor) {
      // Ya está a la vista (por el foco y ahora también el ratón): sin volver a entrar.
      visible.source = source
      return
    }
    if (exitTimer !== null) win.clearTimeout(exitTimer)
    exitTimer = null
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
    tip.textContent = text
    tip.hidden = false
    tip.style.visibility = 'hidden'
    visible = { anchor, source, rect: rectKey(anchor) }
    if (!position()) {
      visible = null
      tip.hidden = true
      tip.style.visibility = ''
      return
    }
    tip.dataset.state = state
    tip.style.visibility = ''
    frame = win.requestAnimationFrame(track)
  }

  function hide(animate: boolean) {
    clearArm()
    if (!visible) return
    visible = null
    lastClosedAt = Date.now()
    if (frame !== null) win.cancelAnimationFrame(frame)
    frame = null
    if (exitTimer !== null) win.clearTimeout(exitTimer)
    exitTimer = null
    if (animate && !calm) {
      tip.dataset.state = 'closed'
      exitTimer = win.setTimeout(() => {
        exitTimer = null
        if (!visible) tip.hidden = true
      }, EXIT_MS)
    } else {
      tip.hidden = true
      delete tip.dataset.state
    }
  }

  const arm = (source: Source) => {
    clearArm()
    if (Date.now() - lastClosedAt < skipMs) show(source, 'instant-open')
    else armTimer = win.setTimeout(() => show(source, 'delayed-open'), delayMs)
  }

  // ---- Puntero y foco ----------------------------------------------------

  function setHover(target: Element | null) {
    hoverTarget = target
    const chain = chainFrom(target)
    const anchor = chain[0] ?? null
    if (anchor === hoverAnchor) {
      // Mismo elemento; quizá un antepasado ganó o perdió su título.
      if (hoverChain.length > 0) {
        hoverChain = chain
        sync()
      }
      return
    }
    const wasShowing = visible?.source === 'hover'
    if (wasShowing) hide(anchor === null)
    clearArm()
    hoverAnchor = anchor
    // Si no cabe en la ventana, el sistema sigue enseñando el suyo: no se guarda nada.
    hoverChain = anchor && fits(anchor, 'hover') ? chain : []
    sync()
    if (anchor && hoverChain.length > 0) arm('hover')
  }

  function clearFocus() {
    if (!focusAnchor) return
    if (visible?.source === 'focus') hide(true)
    focusAnchor = null
    sync()
  }

  const keyboardFocus = (el: Element) => {
    const mode = doc.documentElement.dataset.input
    if (mode) return mode === 'keyboard'
    try {
      return el.matches(':focus-visible')
    } catch {
      return false
    }
  }

  /** Un cambio de `title` en lo que está bajo el puntero se atiende en cuanto pasa. */
  function queueRecheck() {
    if (recheckQueued) return
    recheckQueued = true
    queueMicrotask(() => {
      recheckQueued = false
      if (disposed) return
      if (visible && !hasTip(visible.anchor)) hide(false)
      if (focusAnchor && !hasTip(focusAnchor)) clearFocus()
      if (hoverTarget) setHover(hoverTarget.isConnected ? hoverTarget : null)
      else sync()
    })
  }

  /** Cierra el tooltip; no vuelve hasta que el puntero o el foco pasen a otro elemento. */
  const dismiss = () => hide(true)

  const onPointerOver = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return setHover(null)
    pointer = { x: event.clientX, y: event.clientY }
    setHover(isElement(event.target) ? event.target : null)
  }
  const onPointerOut = (event: PointerEvent) => {
    // Sin relatedTarget, el puntero salió de la ventana.
    if (!event.relatedTarget) setHover(null)
  }
  const onPointerMove = (event: PointerEvent) => {
    pointer = { x: event.clientX, y: event.clientY }
  }
  const onPointerDown = () => dismiss()
  const onKeyDown = (event: KeyboardEvent) => {
    // Como el tooltip del sistema: cualquier tecla lo cierra (Escape incluida), sin quitársela a nadie.
    if (MODIFIER_KEYS.has(event.key)) return
    if (visible || armTimer !== null) dismiss()
  }
  const onScroll = (event: Event) => {
    const anchor = visible?.anchor ?? (armTimer !== null ? hoverAnchor : null)
    if (!anchor) return
    const target = event.target
    if (target === doc || target === doc.documentElement || (target instanceof win.Node && target.contains(anchor))) dismiss()
  }
  const onFocusIn = (event: FocusEvent) => {
    const el = isElement(event.target) ? event.target : null
    if (el === focusAnchor) return
    clearFocus()
    if (!el || !hasTip(el) || isTextEntry(el) || !keyboardFocus(el) || !fits(el, 'focus')) return
    focusAnchor = el
    sync()
    show('focus', 'instant-open')
  }
  const onFocusOut = (event: FocusEvent) => {
    if (event.target === focusAnchor) clearFocus()
  }
  const onWindowBlur = (event: Event) => {
    if (event.target === win) dismiss()
  }
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') hide(false)
  }

  const observer = new win.MutationObserver((records) => {
    let recheck = false
    for (const record of records) {
      const el = record.target as Element
      const stash = stashes.get(el)
      if (stash) {
        if (el.hasAttribute('title')) adopt(el, stash)
      } else if (hoverTarget && el.contains(hoverTarget)) recheck = true
    }
    if (recheck) queueRecheck()
  })
  observer.observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: ['title'] })

  const capture = { capture: true, passive: true } as const
  doc.addEventListener('pointerover', onPointerOver, capture)
  doc.addEventListener('pointerout', onPointerOut, capture)
  doc.addEventListener('pointermove', onPointerMove, capture)
  doc.addEventListener('pointerdown', onPointerDown, capture)
  doc.addEventListener('scroll', onScroll, capture)
  doc.addEventListener('focusin', onFocusIn, true)
  doc.addEventListener('focusout', onFocusOut, true)
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('keydown', onKeyDown, true)
  win.addEventListener('blur', onWindowBlur)

  return {
    setCalm(next) {
      calm = next
      if (calm) tip.dataset.calm = ''
      else delete tip.dataset.calm
    },
    dispose() {
      if (disposed) return
      disposed = true
      hide(false)
      if (exitTimer !== null) win.clearTimeout(exitTimer)
      observer.disconnect()
      doc.removeEventListener('pointerover', onPointerOver, capture)
      doc.removeEventListener('pointerout', onPointerOut, capture)
      doc.removeEventListener('pointermove', onPointerMove, capture)
      doc.removeEventListener('pointerdown', onPointerDown, capture)
      doc.removeEventListener('scroll', onScroll, capture)
      doc.removeEventListener('focusin', onFocusIn, true)
      doc.removeEventListener('focusout', onFocusOut, true)
      doc.removeEventListener('visibilitychange', onVisibility)
      win.removeEventListener('keydown', onKeyDown, true)
      win.removeEventListener('blur', onWindowBlur)
      hoverChain = []
      focusAnchor = null
      for (const el of [...stashes.keys()]) restore(el)
      tip.remove()
      probe.remove()
      descriptions.remove()
    },
  }
}
