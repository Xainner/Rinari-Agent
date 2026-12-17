/**
 * `@Rinari` desde la caja de cualquier chat (RC-11, idea-presencia §3.3): el
 * mensaje le llega a Rinari con ese chat de contexto, no al chat. Solo cuenta
 * al principio del mensaje: es a quién va, no una palabra en medio.
 */
export const RINARI_MENTION = '@Rinari'

/** Lo que va para Rinari sin la mención; `null` si el mensaje no empieza por `@Rinari`. */
export function rinariMessage(text: string): string | null {
  const match = /^\s*@rinari(?=$|[\s,.:;!?¡¿])[\s,.:;]*/i.exec(text)
  return match ? text.slice(match[0].length).trim() : null
}

/** La caja ofrece «Rinari» mientras se escribe la mención al principio («@», «@ri»…). */
export function offersRinari(text: string): boolean {
  const match = /^@([^\s]*)$/.exec(text)
  return match !== null && 'rinari'.startsWith(match[1].toLowerCase())
}
