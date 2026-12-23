import { platform } from '../platform'
import type {
  CandidateDecision,
  CandidateEdits,
  LearnedFactsMode,
  MemoryCandidate,
  MemoryCandidatesResult,
  MemoryExport,
  MemoryImportSummary,
  MemoryListResult,
  MemoryRecord,
  MemorySettings,
} from '../features/memory/types'

/** Cada entorno recuerda lo suyo: sin nombrarlo, la llamada va al que está en uso. */
const at = (engine?: string) => (engine ? { engine } : undefined)

/**
 * Memoria personal del Engine. Cada llamada es una fila de
 * `docs/migration/desktop-command-contract.json`; el renderer no guarda ni
 * decide nada: el Engine es la autoridad sobre lo que Rinari recuerda.
 */
export const memoryApi = {
  settingsGet: (engine?: string) => platform().command<MemorySettings>('memory_settings_get', undefined, at(engine)),
  settingsSet: (learned_facts: LearnedFactsMode, engine?: string) =>
    platform().command<MemorySettings>('memory_settings_set', { learned_facts }, at(engine)),
  // `all`: también los hechos aprendidos de un proyecto, no solo los personales.
  list: (engine?: string) => platform().command<MemoryListResult>('memory_list', { scope: 'all' }, at(engine)),
  search: (query: string, engine?: string) => platform().command<MemoryListResult>('memory_search', { query, scope: 'all' }, at(engine)),
  get: (id: string, engine?: string) => platform().command<{ record: MemoryRecord }>('memory_get', { id }, at(engine)),
  update: (id: string, expected_revision: number, fields: { text?: string; topic?: string }, engine?: string) =>
    platform().command<{ record: MemoryRecord }>('memory_update', { id, expected_revision, ...fields }, at(engine)),
  /** Mover a otro lugar (#75): general, el perfil activo o un proyecto. */
  move: (id: string, place: string, target: { place_ref?: string; project_root?: string } = {}, engine?: string) =>
    platform().command<{ record: MemoryRecord }>('memory_move', { id, place, ...target }, at(engine)),
  /** `undo`: además recupera lo que ese guardado había reemplazado (el «Deshacer» del aviso). */
  forget: (id: string, expected_revision: number, undo = false, engine?: string) =>
    platform().command<{ id: string; forgotten: boolean }>('memory_forget', { id, expected_revision, ...(undo ? { undo } : {}) }, at(engine)),
  /** Archivo portátil: recuerdos y lo olvidado, con su digest. */
  exportBundle: (engine?: string) => platform().command<MemoryExport>('memory_export', undefined, at(engine)),
  /** `dry_run`: el resumen sin escribir nada, para que la persona confirme. */
  importBundle: (bundle: Record<string, unknown>, digest: string, dry_run: boolean, engine?: string) =>
    platform().command<MemoryImportSummary>('memory_import', { bundle, digest, dry_run }, at(engine)),
  candidates: (status: 'pending' | 'resolved' | 'all' = 'all', engine?: string) =>
    platform().command<MemoryCandidatesResult>('memory_candidates_list', { status }, at(engine)),
  /** El Engine responde `{candidate}`; se acepta también la fila sola. */
  resolveCandidate: async (id: string, decision: CandidateDecision, edits: CandidateEdits = {}, where: { place?: string; project_root?: string } = {}, engine?: string) => {
    const result = await platform().command<MemoryCandidate | { candidate: MemoryCandidate }>(
      'memory_candidate_resolve',
      { id, decision, ...(decision === 'allow_once' ? { ...edits, ...where } : {}) },
      at(engine),
    )
    return 'candidate' in result && result.candidate && typeof result.candidate === 'object'
      ? result.candidate
      : (result as MemoryCandidate)
  },
}
