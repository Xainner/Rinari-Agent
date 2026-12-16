import { useSyncExternalStore, type ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { useI18n } from '../../i18n'
import OutsideIndicator from '../../features/remote/OutsideIndicator'
import WakeIndicator from '../../features/conversation/WakeIndicator'
import type { WorkspaceView } from '../../stores/ui'
import WorkspaceViewSwitcher from './WorkspaceViewSwitcher'

interface AppStatusBarProps {
  /** Contenido contextual (título/proyecto de la conversación, nombre de la vista auxiliar…). */
  context?: ReactNode
  selectedView: WorkspaceView | null
  onSelectView: (view: WorkspaceView) => void
  toggleShortcut: string
  /** Sesiones que requieren intervención (aprobaciones, preguntas). */
  attentionCount: number
  /** Sesiones del board con atención pendiente (badge del selector). */
  boardAttentionCount?: number
  onOpenMobileSidebar: () => void
  /**
   * Alterna el sidebar. Es la **única** autoridad visible en desktop: antes la
   * barra sólo sabía expandir y colapsar estaba escondido dentro del campo de
   * búsqueda, así que el control que se espera aquí parecía roto.
   */
  onToggleSidebar: () => void
  sidebarCollapsed: boolean
  /**
   * Los botones de las vistas del panel lateral de la sesión destino (#47):
   * la abierta en Normal, el panel enfocado en Boards. Sin conversación, nada.
   */
  dockViews?: ReactNode
  /** Rinari Agency: tiene su propio Normal | Agencia en la barra lateral; aquí no va Normal | Boards. */
  hideViewSwitcher?: boolean
  /** Durante el splash la barra puede pintarse con controles deshabilitados. */
  disabled?: boolean
  /** Lista de pendientes del board (menú accesible), junto al resumen. */
  attentionMenu?: ReactNode
}

/** El mismo punto que `lg:` en `AppShell`: por debajo el sidebar es un cajón. */
const DESKTOP_QUERY = '(min-width: 1024px)'

function subscribeDesktop(change: () => void): () => void {
  const query = typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY) : null
  query?.addEventListener('change', change)
  return () => query?.removeEventListener('change', change)
}

function isDesktop(): boolean {
  return typeof window.matchMedia !== 'function' || window.matchMedia(DESKTOP_QUERY).matches
}

/**
 * Barra superior de estado de la aplicación (48–52 px), bajo la decoración
 * nativa. Persiste en home, conversación, Boards y vistas auxiliares; nunca
 * depende de que la conversación tenga mensajes.
 *
 * Su fondo es la zona para arrastrar la ventana; los controles no (CSS).
 */
export default function AppStatusBar({
  context,
  selectedView,
  onSelectView,
  toggleShortcut,
  attentionCount,
  boardAttentionCount = 0,
  hideViewSwitcher = false,
  onOpenMobileSidebar,
  onToggleSidebar,
  sidebarCollapsed,
  dockViews,
  disabled = false,
  attentionMenu,
}: AppStatusBarProps) {
  const { t } = useI18n()
  // Un solo control para el sidebar. Antes había dos, uno oculto por anchura
  // con utilidades de Tailwind que `.app-topbar-icon` anulaba, y se veían ambos.
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, () => true)
  const sidebarLabel = !desktop ? t('chat.openMenu') : sidebarCollapsed ? t('shell.expand') : t('shell.collapse')
  return (
    <header className="app-topbar" aria-label={t('topbar.label')}>
      <div className="app-topbar-leading">
        <button
          type="button"
          onClick={desktop ? onToggleSidebar : onOpenMobileSidebar}
          aria-label={sidebarLabel}
          title={sidebarLabel}
          aria-pressed={desktop ? !sidebarCollapsed : undefined}
          className="app-topbar-icon"
          disabled={disabled}
        >
          <Menu size={18} />
        </button>
        <div className="app-topbar-context">{context}</div>
      </div>
      <div className="app-topbar-center">
        {!hideViewSwitcher && (
          <WorkspaceViewSwitcher
            selected={selectedView}
            onSelect={onSelectView}
            toggleShortcut={toggleShortcut}
            attentionCount={boardAttentionCount}
            disabled={disabled}
          />
        )}
      </div>
      <div className="app-topbar-trailing">
        <WakeIndicator />
        <OutsideIndicator />
        {attentionCount > 0 && (
          <span className="app-topbar-summary" role="status" aria-live="polite">{attentionCount === 1 ? t('topbar.attentionOne') : t('topbar.attention', { n: attentionCount })}</span>
        )}
        {attentionMenu}
        {!disabled && dockViews}
      </div>
    </header>
  )
}
