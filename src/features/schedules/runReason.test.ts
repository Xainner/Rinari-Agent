// Lo que el Engine deja dicho de una ejecución: códigos, frases en inglés con
// un dato dentro y notas entre paréntesis. El dueño lo lee en su idioma.
import { describe, expect, it } from 'vitest'
import { translate, type I18nKey } from '../../i18n'
import { reasonText, summaryText } from './runReason'

const t = (key: I18nKey, vars?: Record<string, string | number>) => translate('es', key, vars)
const en = (key: I18nKey, vars?: Record<string, string | number>) => translate('en', key, vars)

const GAVE_UP = 'failed 3 times on this change of the folder: it waits for the next one'
const TRUNCATED = 'the folder has more than 5000 files: only the first 5000 are watched'

describe('why a run ended that way', () => {
  it('says each code in words', () => {
    for (const reason of [
      'missed', 'previous_run_active', 'engine_restarted', 'conversation_deleted', 'cancelled_by_owner', 'task_deleted', 'presence_off',
      'loop', 'stagnation', 'emergency_limit', 'empty_response',
      'nothing new', 'condition not met', 'daily limit reached', 'watching the folder from now', 'no changes in the folder',
    ]) {
      expect(reasonText(reason, t)).toMatch(/^[A-ZÁÉÍÓÚ].*\.$/)
      expect(reasonText(reason, t)).not.toContain(reason)
    }
  })

  it('says one missed as it is, with the app closed or the PC asleep: the same with its time or without it', () => {
    for (const say of [t, en]) {
      expect(`${reasonText('missed', say).slice(0, -1)}: 8:00.`).toBe(say('schedules.missedAt', { when: '8:00' }))
      expect(reasonText('missed', say)).not.toMatch(/cerrada|closed/)
    }
  })

  it.each([
    ['nobody answered in time: fs.write: D:/notas/a.md', 'Nadie respondió a tiempo el permiso que pedía: fs.write: D:/notas/a.md'],
    // Lo que pedía va tal cual: ni un `$&` ni un paréntesis suyo se tocan.
    ['nobody answered in time: process.exec: echo $& (mi_nota)', 'Nadie respondió a tiempo el permiso que pedía: process.exec: echo $& (mi_nota)'],
    ['exit code -1', 'Código de salida -1'],
    ['timed out after 600s', 'Se cortó al cumplir su tiempo límite: 600 s.'],
    ['timed out after 0.5s', 'Se cortó al cumplir su tiempo límite: 0.5 s.'],
    ['Not run: it would erase the drive', 'No corrió, su comando no está permitido: it would erase the drive'],
    ['Not run: on the catastrophic list: the command deletes the system root, a whole drive or the home folder; Rinari never runs it', 'No corrió: su comando borra la raíz del sistema, un disco entero o la carpeta personal, y eso Rinari no lo ejecuta nunca.'],
    ['Not run: on the catastrophic list: the command formats a disk; Rinari never runs it', 'No corrió: su comando formatea un disco, y eso Rinari no lo ejecuta nunca.'],
    ['Not run: on the catastrophic list: the command formats a drive; Rinari never runs it', 'No corrió: su comando formatea un disco, y eso Rinari no lo ejecuta nunca.'],
    ['Not run: on the catastrophic list: the command repartitions disks; Rinari never runs it', 'No corrió: su comando cambia las particiones de los discos, y eso Rinari no lo ejecuta nunca.'],
    ['Not run: on the catastrophic list: the command writes straight to a physical disk; Rinari never runs it', 'No corrió: su comando escribe directamente en un disco físico, y eso Rinari no lo ejecuta nunca.'],
    ['Not run: on the catastrophic list: the command is a fork bomb; Rinari never runs it', 'No corrió: su comando se copia a sí mismo sin parar, y eso Rinari no lo ejecuta nunca.'],
    ['Not run: command targets private restoration data', 'No corrió: su comando toca los datos con los que Rinari deshace los cambios.'],
    ['Its agent was archived.', 'Su agente está archivado.'],
    ['The Agency is not running.', 'La Agency no está en marcha.'],
    ['The connector gmail is not available to this rule.', 'El conector gmail no está disponible para esta regla.'],
    ['gmail · send_mail is blocked in its permissions.', 'gmail · send_mail está bloqueada en sus permisos.'],
    ['gmail · send_mail may change or send something, so it is not called to rehearse.', 'gmail · send_mail puede cambiar o enviar algo: no se llama para probar.'],
    ["Ana used today's budget; raise it or wait until tomorrow.", 'Ana gastó su presupuesto de hoy: súbelo o espera a mañana.'],
    ["The team Ventas used today's budget.", 'El equipo Ventas gastó su presupuesto de hoy.'],
    ["The Agency used today's budget.", 'La Agency gastó su presupuesto de hoy.'],
    ['Session session_01K is closed; resume it before starting turns.', 'Su conversación está cerrada.'],
    ['This agent was archived; its conversation is read-only.', 'Su agente está archivado.'],
    ['An archived team runs no flows.', 'Su equipo está archivado: no corre flujos.'],
    ['No flow named flow_01K in the team «Ventas».', 'Su flujo ya no está en el equipo Ventas.'],
    [
      'The flow «Informe» waits for what Ana, Beto (ventas) still need (the team\'s «To get started» list).',
      'El flujo «Informe» espera lo que le falta a Ana, Beto (ventas): míralo en «Para empezar» del equipo.',
    ],
  ])('says «%s» in the owner’s language', (reason, words) => {
    expect(reasonText(reason, t)).toBe(words)
    // Con una nota detrás se dice igual, y en inglés no se queda en español.
    expect(reasonText(`${reason} (${TRUNCATED})`, t)).toContain('la carpeta tiene más de 5000 archivos')
    expect(reasonText(reason, en)).not.toBe(words)
  })

  it.each([
    ['the Agency is not running', 'No se entregó: la Agency no está en marcha.'],
    ['its agent was archived', 'No se entregó: su agente está archivado.'],
    ['its team no longer exists', 'No se entregó: su equipo ya no existe.'],
    ['that teammate is no longer in the team', 'No se entregó: ese compañero ya no está en el equipo.'],
    ['Ana is no longer in Ventas', 'No se entregó: Ana ya no está en Ventas.'],
    ['Sin red', 'No se entregó: Sin red'],
    ['posted, but not woken: Pedro (unknown_name), Ana María (too_many_mentions)', 'Se publicó en la oficina, pero no despertó a Pedro, Ana María.'],
    ['posted, but not woken: Beto (ventas) (not_in_team), Ana (turno_b) (too_many_hops)', 'Se publicó en la oficina, pero no despertó a Beto (ventas), Ana (turno_b).'],
  ])('a result that did not arrive because «%s»', (why, words) => {
    expect(reasonText(`not delivered: ${why}`, t)).toBe(words)
  })

  it('a note behind the reason goes with it, and the reason is still told in words', () => {
    const watched = 'la carpeta tiene más de 5000 archivos: solo se vigilan los primeros 5000'
    const gaveUp = 'falló 3 veces con el mismo cambio de la carpeta: espera al siguiente'
    expect(reasonText(`Sin red (${GAVE_UP})`, t)).toBe(`Sin red (${gaveUp})`)
    expect(reasonText(`exit code 3 (${GAVE_UP})`, t)).toBe(`Código de salida 3 (${gaveUp})`)
    expect(reasonText(`exit code 3 (${GAVE_UP}) (${TRUNCATED})`, t)).toBe(`Código de salida 3 (${gaveUp}) (${watched})`)
    expect(reasonText(`loop (${TRUNCATED})`, t)).toBe(`Se detuvo sola: se repetía sin avanzar (${watched}).`)
    expect(reasonText(`nobody answered in time: fs.write: D:/a.md (${TRUNCATED})`, t)).toBe(`Nadie respondió a tiempo el permiso que pedía: fs.write: D:/a.md (${watched})`)
    expect(reasonText(TRUNCATED, t)).toBe('La carpeta tiene más de 5000 archivos: solo se vigilan los primeros 5000.')
    expect(reasonText(GAVE_UP, t)).toBe('Falló 3 veces con el mismo cambio de la carpeta: espera al siguiente.')
  })

  it('an error is said as it came', () => {
    for (const error of ['gmail no respondió', 'No such file (os error 2)', 'It used too much memory.', '']) {
      expect(reasonText(error, t)).toBe(error)
    }
  })

  it('and in English too', () => {
    expect(reasonText(`loop (${TRUNCATED})`, en)).toBe('It stopped on its own: it kept repeating itself without progress (the folder has more than 5000 files: only the first 5000 are watched).')
    expect(reasonText('not delivered: its team no longer exists', en)).toBe('It was not delivered: its team no longer exists.')
  })
})

it('a rule that started a flow says so; what the model or a program said is left alone', () => {
  expect(summaryText('Started the flow «Informe semanal» (run flowrun_1).', t)).toBe('Empezó el flujo «Informe semanal».')
  expect(summaryText('Revisé el correo: nada urgente.', t)).toBe('Revisé el correo: nada urgente.')
})
