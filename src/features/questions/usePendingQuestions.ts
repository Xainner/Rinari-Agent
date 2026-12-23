import { toast } from 'sonner'
import { desktopApi, type QuestionRequest } from '../../services/desktop'
import { commandMessage } from '../../services/engine'
import { sessionResource } from '../engine/sessionResource'

/**
 * Preguntas pendientes por sesión: una sola carga compartida por todos los
 * consumidores (tarjetas de preguntas, badge del header de un panel, tira
 * colapsada, contadores).
 */
const EMPTY: QuestionRequest[] = Object.freeze([]) as unknown as QuestionRequest[]
const TURN_ENDS = new Set(['turn.completed', 'turn.failed', 'turn.cancelled', 'turn.stopped'])

const questions = sessionResource<QuestionRequest[]>({
  ask: async (sessionId) => {
    const result = await desktopApi.questions(sessionId)
    const pending = result.questions.filter((item) => item.session_id === sessionId && item.status === 'pending')
    return pending.length === 0 ? EMPTY : pending
  },
  touchedBy: (event) => event.event.startsWith('question.') || TURN_ENDS.has(event.event),
  onFailure: (error) => toast.error(commandMessage(error)),
})

/**
 * Acceso sin hook para controladores (board): mantiene viva la colección de
 * esa sesión mientras haya un suscriptor y devuelve la lista actual.
 */
export const subscribePendingQuestions = questions.subscribe

export function getPendingQuestions(sessionId: string): QuestionRequest[] {
  return questions.get(sessionId) ?? EMPTY
}

/** The same, telling «none» apart from «nobody has said yet» (`null`). */
export function knownPendingQuestions(sessionId: string): QuestionRequest[] | null {
  return questions.get(sessionId) ?? null
}

/** Preguntas pendientes de una sesión (referencia estable entre renders). */
export function usePendingQuestions(sessionId: string): QuestionRequest[] {
  return questions.use(sessionId) ?? EMPTY
}

export function useKnownPendingQuestions(sessionId: string): QuestionRequest[] | null {
  return questions.use(sessionId) ?? null
}

/** Vuelve a consultar solo esa sesión (tras resolver/omitir una pregunta). */
export const refreshPendingQuestions = questions.refresh

/** Para pruebas: descarta el estado compartido. */
export const resetPendingQuestionsForTests = questions.resetForTests
