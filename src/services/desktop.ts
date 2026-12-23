import type { SessionSummary } from './engine'

import type {
  QuestionRequest,
  FilePreview,
  WebPreview,
} from '../types/protocol.generated'
import { platform } from '../platform'

export type { WebPreview } from '../types/protocol.generated'
export type { QuestionRequest, FilePreview } from '../types/protocol.generated'

export interface FileWatch {
  watch_id: string
  preview: FilePreview
}

export interface FileChangedEvent {
  watch_id: string
  session_id: string
  path: string
  revision: number
  state: 'changed' | 'deleted' | 'recreated'
}

export const desktopApi = {
  startPreview: (
    session_id: string,
    path: string,
    turn_id?: string,
    run_dev = false,
    dev_url?: string,
  ) =>
    platform().command<WebPreview>('workspace_preview_start', {
      session_id,
      path,
      turn_id,
      run_dev,
      dev_url,
    }),
  previewStatus: (session_id: string, preview_id: string) =>
    platform().command<WebPreview>('workspace_preview_status', { session_id, preview_id }),
  stopPreview: (session_id: string, preview_id: string) =>
    platform().command<{ stopped: boolean }>('workspace_preview_stop', {
      session_id,
      preview_id,
    }),
  /** Lo que está en marcha en el proyecto: «En marcha» del navegador (plan 0.4.0 #46). */
  listPreviews: (session_id: string) =>
    platform().command<{ previews: Array<{ preview_id: string; session_id: string; url: string; label: string; kind: string }> }>(
      'workspace_preview_list',
      { session_id },
    ),
  /** El Engine valida la ruta y el host la abre; no es un método del Engine. */
  openFile: (session_id: string, path: string, turn_id?: string) =>
    platform().files.openExternal({ session_id, path, turn_id }),
  moveSession: (session_id: string, project_id: string | null) =>
    platform().command<{ session: SessionSummary }>('session_move', {
      session_id,
      project_id,
    }),
  readFile: (session_id: string, path: string, turn_id?: string) =>
    platform().command<FilePreview>('workspace_file_read', { session_id, path, turn_id }),
  watchFile: (session_id: string, path: string, turn_id?: string) =>
    platform().command<FileWatch>('workspace_file_watch', { session_id, path, turn_id }),
  /**
   * El Engine sólo retira un watch de la sesión que lo abrió: en Boards un
   * mismo renderer tiene watches de varias sesiones.
   */
  unwatchFile: (session_id: string, watch_id: string) =>
    platform().command<Record<string, never>>('workspace_file_unwatch', { session_id, watch_id }),
  /** `engine`: el entorno de esa conversación, si quien llama lo sabe y la lista quizá no. */
  questions: (session_id: string, engine?: string) =>
    platform().command<{ questions: QuestionRequest[] }>('question_list', { session_id }, engine ? { engine } : undefined),
  answer: (
    request: QuestionRequest,
    answers: Record<string, string | string[]>,
    skip = false,
  ) =>
    platform().command<QuestionRequest>('question_resolve', {
      session_id: request.session_id,
      request_id: request.request_id,
      answers,
      status: skip ? 'skipped' : 'answered',
    }),
}
