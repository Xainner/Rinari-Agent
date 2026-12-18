/**
 * Una vuelta de uso directo (idea-presencia §7.2, RC-17): Rinari vive en un
 * servidor y usó una herramienta en esta PC. Su conversación aquí es la
 * tubería de esa llamada; quien le responde al dueño es la conversación de
 * ella en el servidor. Así que su final no avisa ni suena aquí: cada
 * herramienta sería un «Rinari terminó». Lo que pida permiso sí avisa (eso va
 * por las intervenciones, no por el final).
 */
export function isDirectUse(origin: unknown): boolean {
  if (!origin || typeof origin !== 'object') return false
  const { kind, direct } = origin as { kind?: unknown; direct?: unknown }
  return kind === 'environment' && Boolean(direct) && typeof direct === 'object'
}
