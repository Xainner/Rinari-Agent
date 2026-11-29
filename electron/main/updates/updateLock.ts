/**
 * Una actualización en curso, vista desde la app. El instalador, al lanzarse
 * con `--updated`, abre sin compartir un archivo en el temporal del usuario
 * mientras dura (`installer/setup/src-tauri/src/operations.rs`,
 * `update_lock_path`). Si la app se abre en ese hueco, no puede abrirlo:
 * avisa y se cierra en vez de arrancar la versión vieja, que además bloquearía
 * la carpeta que el instalador tiene que mover.
 */
import { closeSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** La misma ruta que calcula el instalador para esta identidad de la app. */
export function updateLockPath(appId: string, temp: string = tmpdir()): string {
  return join(temp, `${appId}.update.lock`)
}

/**
 * `true` solo si otro proceso tiene el candado abierto. Un archivo que quedó de
 * un instalador que murió no cuenta: nadie lo tiene y se abre sin problema.
 */
export function updateInProgress(path: string): boolean {
  try {
    closeSync(openSync(path, 'r'))
    return false
  } catch (error) {
    // ERROR_SHARING_VIOLATION llega como EBUSY.
    return (error as NodeJS.ErrnoException).code === 'EBUSY'
  }
}
