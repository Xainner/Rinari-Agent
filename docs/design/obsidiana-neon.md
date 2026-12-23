# Obsidiana neón — sistema de diseño de Rinari Agent

Vigente desde el rediseño de octubre de 2026. Es la referencia para cualquier
pantalla nueva o cambio visual. Si algo aquí choca con las reglas de [AGENTS.md](../../AGENTS.md) «Accesibilidad»
o «La interfaz no exagera», mandan esas reglas.

## 1. Identidad

Tinta negra con el violeta neón de los audífonos de Rinari. Superficies de
vidrio sobre una nebulosa tenue, líneas finas teñidas de violeta y **un solo
acento fuerte por pantalla** (el botón principal o el estado que importa).
Magenta solo en degradados; cian para lo que hacen los subagentes y la
selección.

Rinari aparece cuando aporta: su expresión sigue el **estado real** (turno,
Engine, dictado). Nunca adorna un resultado ni sustituye al texto que lo dice.

## 2. Tokens (`src/styles/index.css`, bloque `:root`)

Una sola fuente. Las pantallas usan nombres semánticos, nunca hex:

| Uso | Token |
|---|---|
| Fondos, del más oscuro al más elevado | `--bg-app`, `--bg-sidebar`, `--bg-subtle`, `--bg-elevated`, `--bg-hover`, `--bg-active`, `--bg-inset` |
| Líneas | `--line-1` (separadores), `--line-2` (bordes de control), `--line-3` (hover/foco) |
| Texto | `--text`, `--text-muted`, `--text-subtle` |
| Marca | `--accent` (violeta 500), `--accent-2` (violeta claro: enlaces, iconos), `--accent-3` (magenta), `--grad-brand`, `--grad-text` |
| Estado | `--success`, `--warning`, `--danger`, `--info`, `--agent` (cian) |
| Radios | `--r-xs` 6 · `--r-sm` 9 · `--r-md` 12 · `--r-lg` 16 · `--r-xl` 22 |
| Sombras | `--sh-1/2/3`, `--sh-pop`, `--glow-1/2`, `--inset-hi` |
| Movimiento | `--dur-fast` 120 ms · `--dur-base` 220 ms · `--dur-slow` 420 ms · `--ease-out`, `--ease-spring` |

`--bg-subtle` es también el color del chrome nativo (`electron/shared/chrome.ts`);
una prueba compara los dos.

El tema claro está **en preparación**: será un segundo bloque con los mismos
nombres. Hasta que todas las pantallas lo soporten, Apariencia no lo ofrece.

## 3. Tipografía

- **Bricolage Grotesque** (`font-display`): títulos, el nombre de Rinari, cifras grandes.
- **Instrument Sans**: cuerpo y controles (12–15 px; 13 px por defecto en controles).
- **JetBrains Mono**: código, rutas, IDs, comandos.

Las tres van empaquetadas (sin red).

## 4. Componentes canónicos

Antes de escribir estilos, usa lo que ya existe:

- Botones: clases `.btn` + `btn-primary | btn-secondary | btn-ghost | btn-quiet | btn-danger` y tamaños `btn-sm | btn-xs | btn-lg | btn-icon` (también vía `<Button>`).
- Campos: `.field-input`, `.field-label`, `.field-hint`.
- Selectores: `<Select>` de `src/components/ui/select.tsx` (disparador con icono, nombre y chevron; lista `.r-pop` en un portal con iconos, check, insignia, grupos y opciones deshabilitadas; `compact` para barras). Se abre hacia arriba si abajo no cabe, la lista larga se desplaza por dentro y desde 10 opciones trae un campo que filtra al escribir. Nada de `<select>` nativo: su lista es el menú del sistema, y un test falla si aparece uno. Los códigos de idioma se muestran por su nombre (`languageName` de `src/lib/languageNames.ts`).
- Progreso: `<ProgressBar>` de `src/components/ui/progress-bar.tsx` (indeterminada sin `value`). Un test falla si aparece un `<progress>` nativo.
- Casillas: `<input type="checkbox" className="r-checkbox">` (dibuja su check al marcarse y una raya con `indeterminate`); nada de `accent-color` sobre la casilla del sistema.
- Chips de estado: `.r-chip` con `data-tone` (`accent`, `success`, `warning`, `danger`; sin tono, neutro). Una superficie solo ajusta tamaño (`.skill-status`, `.goal-chip`), no colores.
- Pestañas y segmentados: `.seg-tabs` / `.seg-tab` con la píldora `.seg-tab-pill` (framer-motion `layoutId`); navegación por flechas.
- Overlays: `Dialog`, `AlertDialog`, `DropdownMenu`, `Popover`, `Tooltip` de `src/components/ui` (clases `.r-overlay`, `.r-dialog`, `.r-pop`, `.r-tip` con entrada y salida).
- Tooltips de texto: basta con `title`. La capa `TitleTooltips` (`src/lib/titleTooltips.ts`, montada una vez en cada ventana) lo pinta con `.r-tip` tras 450 ms, o al momento con el foco de teclado, y el recuadro del sistema no sale: mientras el puntero o el foco están encima, el `title` vive en `data-r-title` y el elemento conserva su nombre o descripción accesible. Se cierra con cualquier tecla, al pulsar, al desplazar o al salir. Solo una ventana más pequeña que el tooltip (el orbe plegado) se queda con el del sistema.
- Panel lateral (#47): un botón por vista en la barra de título (`DockViewButtons`, con su indicador vivo) y hasta cuatro vistas en mosaico (`SessionDock`). Una vista nueva del panel se añade a `DockView` en `stores/sessionDock.ts`, con su icono y nombre en `features/session/dockViews.tsx`; no se crea otra barra de pestañas.
- Tarjetas de ajustes: `Section` (`.settings-card`). Tostadas: Sonner con `.rinari-toast`.
- Estados vacíos: un chibi de Rinari + título en display + una frase útil (`.dock-empty`, `.mcp-empty`, `.notify-empty`).
- Estado del turno: vive arriba dentro del composer (`ComposerStatus`), como su cabecera de borde a borde y sin caja propia: cara, paso de la lista («2/3») o acción, la acción con su reloj, el tiempo total y los tokens de salida («↓ 1,2 mil tokens»). La lista de pasos comparte esa barra y se abre hacia arriba. Entra con su alto desde 0 al empezar el turno y se pliega al terminar; en el turno solo queda el trabajo, y al acabar llega la tarjeta «Ha trabajado durante…». En Boards va sin la cara (vive en la cabecera del panel). No pongas otra tarjeta de estado dentro del chat.
- Cambios de un turno (0.4.6): la lista de archivos, con «Revisar» y «Deshacer», vive en la tarjeta «Cambios» del Resumen; el diff y «Deshacer» de cualquier turno, en la vista Cambios del panel. En el chat solo queda la cuenta del pie del turno («N archivos cambiados · Revisar cambios»): no pongas otra tarjeta de cambios dentro del chat.
- Respuesta del turno (0.4.6): una sola por turno, fuera del trabajo plegado. Lo que queda va debajo en `LeftList` (`.turn-left`, «Queda 1 cosa» / «Quedan N cosas», cada cosa con su motivo en gris), nunca como otra burbuja ni metido en el texto. Cada cosa lleva al final de su fila «Hacerlo ahora» (la manda como mensaje del dueño) y «Recordármelo» (la guarda como nota suya), `btn-ghost btn-xs`, que aparecen al pasar el ratón o con el foco y siempre ocupan su sitio; hecha, la acción deja un `.r-chip` («Enviado» en verde, «En tus notas» neutro). El pie de la respuesta lleva «Copiar respuesta» (copia también lo que queda) y «Bifurcar» (`answer-fork`, sigue en una copia hasta esa respuesta), los dos con el mismo estilo discreto que aparece al pasar el ratón.
- Notas de Rinari: «Hacer en otra conversación» es la acción principal, de lado a lado; «Hacer aquí» (`.sticky-note-here`, tinta sobre el papel) va debajo, más baja. La columna de la nota no pasa del papel (`minmax(0, 1fr)`): nada se sale por la derecha. La nota que el dueño guardó con «Recordármelo» dice «Para recordar» (en la nota y en el chip) y no repite su texto. La nota solo se despliega si cabe al lado de la columna de la conversación sin taparla (`ROOM_FOR_NOTE_PX`, unos 1330 px de área de chat); si no, espera como chip.
- Citar desde un mensaje (0.4.6, como Claude Code): al seleccionar texto dentro de un mensaje (`data-quotable`: la burbuja del dueño, un mensaje enviado durante el turno, lo que Rinari escribe mientras trabaja y su respuesta, nunca sus botones) sale la tarjeta `.r-selcard` encima de la selección, nunca sobre ella: la línea citada y «Responder a Rinari» (o el nombre de quien responde en ese chat), con «Copiar», «Preguntar a Rinari» (solo si el panel «Rinari» se ofrece en ese chat) y la flecha que cita. La cita espera como chip encima de la caja (`.composer-quote`, «Con respuesta» si se escribió algo en la tarjeta, con su X) y sale con el siguiente mensaje como Markdown (`> `); la burbuja enviada la dibuja como cita (`.user-quote`), no como líneas `>`. «Citar» también va en el menú contextual. Se cierra con Escape, un clic fuera, al desplazar el chat a mano o si la selección se va, salvo mientras se escribe en ella.
- Barra lateral: cada sesión lleva a sus hijas debajo, y cada hija a las suyas, un nivel más adentro (`session-children` con `data-parent-id`).
- Rinari: `<RinariAvatar state=…>` (`src/features/rinari`). Estados: `idle`, `listening`, `thinking`, `working`, `streaming`, `waiting`, `done`, `error`, `offline`.

No crees una segunda familia de botones, badges o puntos de estado.

## 5. Movimiento

- Todo lo que aparece, entra; todo lo que se va, sale. 120 ms para micro, 220 ms para controles, 420 ms para tarjetas y vistas. Excepción, decidida por el dueño (2026-11-05): una entrada de presentación, la primera vista de algo grande con el arte de Rinari (el héroe de Boards vacío, el arte de Inicio, la oficina del tutorial de Agency), puede durar más, hasta 1,6 s. No vale para controles, tarjetas ni cambios de vista frecuentes.
- Los **bucles** (brillo, órbita, borde que fluye) significan «sigue trabajando» y se apagan al terminar.
- Celebrar solo lo que acaba de pasar: el check de una operación se dibuja si se vio pasar de «en curso» a «completada»; al volver a montarse aparece quieto.
- Con «Reducir animaciones» (sistema o ajuste) queda el cambio de estado, sin desplazamiento ni bucles. En framer-motion usa `useCalmMotion()` y `instant`/`spring` de `src/lib/motion.ts`.
- **Sin rebote en lo que cambia de tamaño.** Un indicador que sigue a un elemento (la píldora de unas pestañas, un subrayado) se mide sobre él y solo se desliza cuando cambia la selección; si cambia el ancho del contenedor se recoloca sin animar. Un `spring` de framer-motion con `layoutId` sobre etiquetas que aparecen o se ocultan por tamaño rebota de un lado a otro: ahí usa una transición sin sobrepaso.
- **Lo que aparece no mueve lo demás.** Un contador, un chip o un aviso que aparece no cambia la altura de su barra ni empuja el contenido: si no cabe, se desplaza o se recorta. Si algo salta mientras el usuario pulsa, el clic cae en otro sitio (la barra de Boards lo comprueba en `boards-fit`).
- **Una animación nunca es necesaria para llegar al estado final.** Si no avanza (ventana sin pintar, CI, equipo lento), el elemento tiene que quedar en su tamaño y estado finales igual: termina también con un temporizador, no solo con `animationend`.
- **Animar cambios, no montajes.** Plegar, desplegar o cerrar un panel se anima cuando el usuario lo cambia, no cada vez que la vista se monta. Para animar una salida sin retener el contenido real (y su navegador nativo), deja un fantasma vacío del mismo tamaño que se pliega. Lo mismo al terminar un turno: el hueco de las operaciones que se pliegan en el resumen lo cierra un fantasma en `--dur-base` (`.turn-fold-ghost`); si el pliegue queda por encima de lo que se lee, el chat compensa el desplazamiento y no se anima nada.
- **El foco lo dibuja el anillo global.** No añadas `outline` propio en `:focus-visible` de botones: hay un anillo neutro común y una prueba lo vigila.
- **Reorganizar no vuelve a montar.** Las vistas del mosaico del panel lateral se colocan con posición absoluta y en un orden fijo del DOM: abrir otra, cambiarlas de sitio o ampliar una solo mueve su caja (con transición), nunca recrea su terminal ni su navegador. Los arrastres se siguen en la ventana, no solo con la captura del puntero: una vista nativa que se mueve puede quitársela.
- **Nada de `transform` ni `filter` en contenedores que tengan dentro el navegador nativo** durante su vida: mueven el rectángulo de la `WebContentsView`. Las vistas entran solo con opacidad; el panel lateral puede deslizarse porque `useNativeBrowser` vuelve a medir en `animationend`/`transitionend`.

## 6. Arte de Rinari

Fuente y proceso en `Documents/Proyectos/rinari-agent/art-v2/` (fuera del repo):
`CHARACTER.md` (invariantes del personaje), `ref/` (referencias oficiales),
`job-*.txt` (prompts de Codex), `out/` (PNG aprobados), `export.py` (WebP 512 px
para la app), `sheet.py` (hoja de revisión), `collect.py` (recoge lo que generó
Codex).

- Expresiones `exp-<nombre>` (bustos cuadrados con el mismo encuadre) y chibis `chibi-<pose>` en `src/assets/rinari/*.webp`; se consumen con `art.expression()` / `art.chibi()` (`src/features/rinari/art.ts`), que cae en una pieza aprobada si falta una.
- Rinari de pie `vn-<pose>` (medio cuerpo largo 2:3, fondo transparente: `hello`, `think`, `wait`, `happy`, `wink`) y su cuarto `room`, traídos de la bienvenida del prototipo móvil (`Documents/Proyectos/rinari-mobile-proto/assets/vn/`); se consumen con `art.standing()` / `art.room()`. Hoy los usa la bienvenida de primer uso: una pose por paso, montadas todas y cruzadas por opacidad.
- Arte del instalador: `build/installer/source/rinari-*.png` (medio cuerpo 2:3, mismo encuadre) y `studio-generated.png`; `npm run installer:art` los verifica y copia.
- Generar: Codex CLI con la skill `imagegen` (guía en `~/.claude/skills/promo-video/references/codex-imagegen.md`), máximo 5 referencias por trabajo, invariantes repetidas en el prompt, fondo transparente real, sin texto.
- Revisar siempre a mano (identidad, accesorios del lado correcto, manos, alfa) con `sheet.py` antes de exportar. Codex dice «revisado» aunque falle.

## 7. Criterios para una pantalla nueva

1. ¿Usa solo tokens y componentes canónicos?
2. ¿Tiene sus estados: cargando, vacío (con arte si aporta), error con salida, y el normal?
3. ¿Dice la verdad? Un dato desconocido no se muestra como cero; «solicitado» no es «hecho»; una opción que no funciona no se ofrece.
4. ¿Entra y sale con el movimiento de §5, y respeta «Reducir animaciones»?
5. ¿Funciona con teclado, foco visible, etiquetas accesibles y sin depender solo del color?
6. ¿Lenguaje llano? En la interfaz no se dice «Engine» ni «motor»: se dice Rinari, «esta versión de Rinari» o el núcleo cuando hace falta. Un contador lleva su singular en el mismo texto, `{n} {n|agente|agentes}`; un test falla si dice «1 agentes».
7. ¿Conserva los ganchos de las pruebas nativas (`tests/ui`)? Clases, `data-*` y `aria-label` que usan los escenarios no se renombran sin actualizar el escenario.
8. Si añade movimiento, ¿las pruebas que miden geometría esperan a que acabe? Antes de medir, espera las animaciones finitas (`document.getAnimations()` sin las infinitas, como en `tests/ui/boards-fit`). Para comprobar que algo no rebota o sí se anima, muestrea cuadro a cuadro con `requestAnimationFrame` (como `dock-pill-resize` y `boards-fold` en `ui-tour`) en lugar de fiarte de una captura.
9. ¿Rinari aparece una sola vez por contexto? En Boards su cara vive en la cabecera del panel y sigue el turno en curso; dentro del chat del panel no se repite.
10. ¿Pasa con movimiento reducido? El CI corre con `prefers-reduced-motion` activado: repite los escenarios tocados con `RINARI_UI_REDUCED_MOTION=1`, y los que miden movimiento lo emulan desactivado (`Emulation.setEmulatedMedia`, como `title-rename-motion`). Nunca un retraso fijo antes de comprobar: espera el estado real con `until(...)`.
11. ¿Se ve bien en el recorrido visual? `npm run ui:e2e -- ui-tour` deja capturas de todas las superficies en `release/evidence/ui/ui-tour/`.
