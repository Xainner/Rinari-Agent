/**
 * Cómo se presenta el navegador nativo a los sitios.
 *
 * El agente de usuario de Electron mete el nombre de la app y `Electron/x`
 * entre `(KHTML, like Gecko)` y `Chrome/x`. Hay sitios que leen ese texto, no
 * reconocen Chrome en él y no abren: WhatsApp Web pide «Chrome 100 o
 * posterior» con un motor Chrome 152. El navegador nativo es un Chromium de
 * verdad, así que se presenta como tal: esos dos tokens se van, y la
 * plataforma y la versión de Chrome quedan como están.
 */
export function plainChromeUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s+Electron\/\S+/g, '')
    .replace(/(\(KHTML, like Gecko\))(?:\s+(?!Chrome\/)\S+)+(?=\s+Chrome\/)/, '$1')
}
