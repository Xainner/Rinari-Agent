import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'

import type { OrbLayout, OrbView } from '../../electron/shared/orb'
import { TitleTooltips } from '../components/ui/title-tooltips'
import { I18nProvider, useI18n } from '../i18n'
import type { OrbBridge } from './bridge'
import { ORB_TONE, OrbBubble, orbStateKey, type OrbSent } from './OrbBubble'
import { OrbSphere } from './OrbSphere'

/** Más que esto con el botón apretado ya es arrastrar, no un clic. */
const DRAG_THRESHOLD = 4
/** Sin usarla este rato (y sin foco), la burbuja se recoge sola. */
export const ORB_IDLE_MS = 20_000
/** Con el foco pero sin tocarla, también, aunque más tarde. */
export const ORB_IDLE_FOCUSED_MS = 60_000

/**
 * La página del orbe: la esfera en su esquina, la píldora con la acción en
 * curso y, abierta, la burbuja hacia el centro de la pantalla. Todo lo que el
 * dueño hace vuelve por el puente; aquí no se decide nada sobre Presencia.
 */
export function OrbApp({ bridge }: { bridge: OrbBridge }) {
  const [view, setView] = useState<OrbView | null>(null)
  const [layout, setLayout] = useState<OrbLayout>({ expanded: false, anchor: 'bottom-right' })
  const [focusTick, setFocusTick] = useState(0)

  useEffect(() => {
    const off = [
      bridge.onView(setView),
      bridge.onLayout(setLayout),
      bridge.onFocus(() => setFocusTick((tick) => tick + 1)),
    ]
    void bridge.ready()
    return () => off.forEach((unsubscribe) => unsubscribe())
  }, [bridge])

  return (
    <I18nProvider lang={view?.lang ?? 'es'}>
      <OrbStage view={view} layout={layout} bridge={bridge} focusTick={focusTick} />
      <TitleTooltips calm={view?.calm === true} />
    </I18nProvider>
  )
}

function OrbStage({ view, layout, bridge, focusTick }: { view: OrbView | null; layout: OrbLayout; bridge: OrbBridge; focusTick: number }) {
  const { t } = useI18n()
  const state = view?.state ?? 'idle'
  const lastActivity = useRef(Date.now())
  const inUse = useRef(false)
  const through = useRef<boolean | null>(null)
  const press = useRef<{ x: number; y: number; dragging: boolean } | null>(null)
  const suppressClick = useRef(false)
  // Lo último que mandó la burbuja. Si no sale, vuelve a su caja, también si
  // la burbuja se recogió mientras tanto: la espera aquí hasta que se abra.
  const lastSent = useRef<OrbSent | null>(null)
  const [returned, setReturned] = useState<OrbSent | null>(null)
  const sent = useCallback((value: OrbSent | null) => { lastSent.current = value }, [])
  const taken = useCallback(() => setReturned(null), [])
  useEffect(() => {
    const copy = lastSent.current
    if (!view?.returned || copy?.id !== view.returned) return
    lastSent.current = null
    setReturned(copy)
  }, [view?.returned])

  const touch = useCallback(() => {
    lastActivity.current = Date.now()
  }, [])
  const onActivity = useCallback((busy: boolean) => {
    inUse.current = busy
    lastActivity.current = Date.now()
  }, [])

  // La burbuja se recoge sola tras un rato sin uso; con algo escrito, no.
  useEffect(() => {
    if (!layout.expanded) return
    lastActivity.current = Date.now()
    const timer = setInterval(() => {
      if (inUse.current) return
      const idle = Date.now() - lastActivity.current
      if (idle >= ORB_IDLE_FOCUSED_MS || (idle >= ORB_IDLE_MS && !document.hasFocus())) {
        // Una vez por rato sin uso: main la recoge y este efecto termina.
        lastActivity.current = Date.now()
        void bridge.collapse()
      }
    }, 2_000)
    return () => clearInterval(timer)
  }, [layout.expanded, bridge])

  // Esc recoge la burbuja.
  useEffect(() => {
    if (!layout.expanded) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void bridge.collapse()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [layout.expanded, bridge])

  // Lo transparente deja pasar el mouse a lo que hay debajo (main reenvía los
  // movimientos aunque la ventana los ignore); el orbe y la burbuja, no.
  const onMouseMove = (event: React.MouseEvent) => {
    touch()
    if (press.current) return
    const target = event.target as Element | null
    const solid = Boolean(target?.closest('.orb-button, .orb-bubble'))
    if (through.current !== !solid) {
      through.current = !solid
      bridge.passthrough(!solid)
    }
  }

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    // Con el botón apretado los movimientos siguen llegando aunque el cursor salga de la ventana.
    event.currentTarget.setPointerCapture?.(event.pointerId)
    press.current = { x: event.screenX, y: event.screenY, dragging: false }
  }
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const current = press.current
    if (!current) return
    if (!current.dragging && Math.hypot(event.screenX - current.x, event.screenY - current.y) > DRAG_THRESHOLD) {
      current.dragging = true
      bridge.drag('start')
    }
    if (current.dragging) bridge.drag('move')
  }
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const current = press.current
    press.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (current?.dragging) {
      suppressClick.current = true
      bridge.drag('end')
    }
  }

  const wake = view?.wake === true
  const label = view
    ? `${t('rinari.name')}: ${t(orbStateKey(state))}${view.pill ? ` · ${view.pill}` : ''}${wake ? ` · ${t('conversation.wake.indicator')}` : ''}`
    : t('rinari.name')

  return (
    <div
      className="orb-stage"
      data-anchor={layout.anchor}
      data-expanded={layout.expanded ? '' : undefined}
      data-calm={view?.calm ? '' : undefined}
      onMouseMove={onMouseMove}
      onKeyDown={touch}
      data-testid="orb-stage"
    >
      {layout.expanded && view && (
        <OrbBubble view={view} bridge={bridge} focusTick={focusTick} onActivity={onActivity} onSent={sent} returned={returned} onReturnedTaken={taken} />
      )}
      <div className="orb-slot">
        <button
          type="button"
          className="orb-button"
          aria-label={layout.expanded ? t('orb.close') : `${label}. ${t('orb.open')}`}
          aria-expanded={layout.expanded}
          title={label}
          data-testid="orb-button"
          data-state={state}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onContextMenu={(event) => {
            // Clic derecho o la tecla de menú: el menú nativo, no el del navegador.
            event.preventDefault()
            void bridge.menu()
          }}
          onClick={() => {
            if (suppressClick.current) {
              suppressClick.current = false
              return
            }
            void bridge.toggle()
          }}
        >
          <OrbSphere state={state} />
        </button>
        {wake && <span className="orb-wake" aria-hidden="true" data-testid="orb-wake" />}
      </div>
      {!layout.expanded && view?.pill && (
        <div className="orb-pill" role="status" data-testid="orb-pill" data-tone={ORB_TONE[state]}>
          <i aria-hidden="true" />
          <span>{view.pill}</span>
        </div>
      )}
    </div>
  )
}
