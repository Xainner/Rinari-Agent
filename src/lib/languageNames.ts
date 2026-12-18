/**
 * El nombre de un idioma («pt» → «Portugués» con la app en español,
 * «Portuguese» en inglés), con mayúscula inicial como va en una lista. Si el
 * sistema no lo conoce, queda el código tal cual.
 */
export function languageName(code: string, uiLanguage: string): string {
  try {
    const name = new Intl.DisplayNames([uiLanguage], { type: 'language' }).of(code)
    if (name && name.toLocaleLowerCase(uiLanguage) !== code.toLocaleLowerCase(uiLanguage)) {
      return name.charAt(0).toLocaleUpperCase(uiLanguage) + name.slice(1)
    }
  } catch {
    // Un código que no es BCP 47: se muestra tal cual.
  }
  return code
}
