import { TitleSwap } from '../TitleSwap'
import { ArrowLeft, ArrowRightLeft } from 'lucide-react'
import { ResumeChip } from '../../features/resume/ResumeChip'
import { useI18n } from '../../i18n'

interface ChatHeaderProps {
  /** null = sin sesión activa. */
  title: string | null
  /** La conversación del título: un cambio a otra no se anima; también da el «Reanuda 17:40» (#24). */
  sessionId?: string | null
  /**
   * La conversación madre de una hija (#40): «← Madre · Encargo» vuelve a
   * ella con un clic. `brief` es el título del encargo.
   */
  mother?: { id: string; title: string; brief?: string | null; onOpen: (id: string) => void } | null
  /**
   * Seguida en otro entorno (plan «Entornos», E6b): «Viene de PC de casa» en
   * la nueva y «Siguió en Servidor» en la que se quedó. `onOpen` es null si
   * ese entorno no está conectado ahora.
   */
  continued?: { from: ContinuedView | null; to: ContinuedView | null } | null
}

export interface ContinuedView {
  name: string
  onOpen: (() => void) | null
}

function ContinuedChip({ view, label, testId }: { view: ContinuedView; label: string; testId: string }) {
  const { t } = useI18n()
  const content = (
    <>
      <ArrowRightLeft size={11} aria-hidden="true" />
      <span className="truncate">{label}</span>
    </>
  )
  return view.onOpen ? (
    <button type="button" className="r-chip chat-header-continued" data-testid={testId} title={t('continue.openThere', { name: view.name })} onClick={view.onOpen}>
      {content}
    </button>
  ) : (
    <span className="r-chip chat-header-continued" data-testid={testId} title={t('continue.notConnected', { name: view.name })}>
      {content}
    </span>
  )
}

/**
 * La barra de título de una conversación solo lleva su título (plan 0.4.0
 * #83): el proyecto se ve en la barra lateral y en Resumen → Entorno, la rama
 * también en Resumen, y el modo y los permisos en el composer (el dueño,
 * 2026-10-17: la etiqueta de permisos de P-4 junto al título sobraba). Un título largo se recorta con
 * «…» y el completo sale al pasar el ratón. Se monta dentro de `AppStatusBar`;
 * no es un segundo header global.
 */
export default function ChatHeader({ title, sessionId = null, mother = null, continued = null }: ChatHeaderProps) {
  const { t } = useI18n()
  if (!title) return null
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2" title={title}>
      {mother && (
        <button
          type="button"
          className="chat-header-mother"
          data-testid="chat-header-mother"
          title={t('sidebar.backToMother', { title: mother.title })}
          onClick={() => mother.onOpen(mother.id)}
        >
          <ArrowLeft size={13} aria-hidden="true" />
          <span className="truncate">{mother.title}</span>
          {mother.brief && <span className="chat-header-brief truncate">· {mother.brief}</span>}
        </button>
      )}
      <TitleSwap
        as="p"
        sessionId={sessionId}
        text={title}
        className="min-w-0 truncate text-sm font-semibold text-[var(--text)]"
      />
      {continued?.from && <ContinuedChip view={continued.from} label={t('continue.cameFrom', { name: continued.from.name })} testId="chat-continued-from" />}
      {continued?.to && <ContinuedChip view={continued.to} label={t('continue.wentTo', { name: continued.to.name })} testId="chat-continued-to" />}
      <ResumeChip sessionId={sessionId} />
      <span className="flex-1" />
    </div>
  )
}
