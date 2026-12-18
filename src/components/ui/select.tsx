import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { useI18n } from '../../i18n'
import { cn } from '../../lib/utils'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './dropdown-menu'
import { SearchField } from './SearchField'

export interface SelectOption<V extends string = string> {
  value: V
  label: string
  /** Icono o logo a la izquierda, en el disparador y en la lista. */
  icon?: ReactNode
  /** Una línea secundaria en la lista (no en el disparador). */
  detail?: string
  /** Una insignia corta a la derecha («Experimental»). */
  badge?: string
  /** Se ve, pero no se puede elegir. */
  disabled?: boolean
  /** Encabezado del grupo (como un `<optgroup>`); las opciones de un grupo van seguidas. */
  group?: string
}

/** Desde cuántas opciones la lista trae un campo para filtrar al escribir. */
export const SELECT_SEARCH_FROM = 10

const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase()

function matches(option: SelectOption, query: string): boolean {
  const needle = fold(query.trim())
  return [option.label, option.detail, option.group, option.value].some((text) => text !== undefined && fold(text).includes(needle))
}

/**
 * Selector canónico (#12): en lugar del selector nativo del navegador, cuya lista abierta
 * es el menú del sistema, un disparador con el estilo de los campos (icono,
 * nombre y chevron) y una lista `.r-pop` en un portal, al menos del ancho del
 * disparador, con iconos, un check en el elegido y una insignia opcional.
 *
 * - Se queda dentro de la ventana: se abre hacia arriba si abajo no cabe y la
 *   lista se desplaza por dentro cuando es larga.
 * - Teclado: flechas, Inicio/Fin, Intro, Esc y escribir para saltar a una
 *   opción. Con muchas opciones (`SELECT_SEARCH_FROM`) trae un campo que filtra
 *   al escribir; Intro elige la primera que queda.
 * - Al abrir, el foco cae en la opción elegida, como en el nativo.
 * - Conserva el `id` para que un `<label htmlFor>` lo nombre; el valor actual
 *   va como descripción, para que el lector de pantalla lo diga.
 */
export function Select<V extends string>({
  id,
  value,
  options,
  onChange,
  label,
  placeholder,
  disabled,
  className,
  compact = false,
  testId,
  onOpenChange,
  searchable,
}: {
  id?: string
  value: V | null
  options: readonly SelectOption<V>[]
  onChange: (value: V) => void
  /** Nombre accesible cuando no hay `<label htmlFor>`. */
  label?: string
  placeholder?: string
  disabled?: boolean
  className?: string
  /** Disparador bajo y sin borde de campo, para barras de herramientas. */
  compact?: boolean
  testId?: string
  /** Al abrir o cerrar la lista (por ejemplo, para cargarla solo cuando se abre). */
  onOpenChange?: (open: boolean) => void
  /** Campo para filtrar al escribir. Por defecto, con `SELECT_SEARCH_FROM` opciones o más. */
  searchable?: boolean
}) {
  const { t } = useI18n()
  const baseId = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const current = options.find((option) => option.value === value) ?? null
  const canSearch = searchable ?? options.length >= SELECT_SEARCH_FROM
  const shown = useMemo(
    () => (canSearch && query.trim() ? options.filter((option) => matches(option, query)) : options),
    [canSearch, options, query],
  )
  // Las opciones seguidas de un mismo grupo van juntas bajo su encabezado.
  const runs = useMemo(() => {
    const out: { group?: string; options: SelectOption<V>[] }[] = []
    for (const option of shown) {
      const last = out[out.length - 1]
      if (last && last.group === option.group) last.options.push(option)
      else out.push({ group: option.group, options: [option] })
    }
    return out
  }, [shown])

  function changeOpen(next: boolean) {
    setOpen(next)
    if (!next) setQuery('')
    onOpenChange?.(next)
  }

  function pick(option: SelectOption<V>) {
    if (option.value !== value) onChange(option.value)
  }

  const items = () => [...(listRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([data-disabled])') ?? [])]

  /** Lleva la opción a la vista dentro de la lista, sin mover nada fuera de ella. */
  function reveal(item: HTMLElement | null | undefined, center = false) {
    const list = listRef.current
    if (!item || !list) return
    const top = item.offsetTop
    if (center) list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2
    else if (top < list.scrollTop) list.scrollTop = top
    else if (top + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + item.offsetHeight - list.clientHeight
  }

  function focusItem(item: HTMLElement | undefined) {
    if (!item) return
    item.focus({ preventScroll: true })
    reveal(item)
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      const all = items()
      focusItem(event.key === 'ArrowDown' ? all[0] : all[all.length - 1])
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      const first = shown.find((option) => !option.disabled)
      if (first) {
        changeOpen(false)
        pick(first)
      }
      return
    }
    if (event.key === 'Escape' || event.key === 'Tab') return
    // Lo que se escribe se queda en el campo: el «escribir para saltar» del menú movería el foco a una opción.
    event.stopPropagation()
  }

  function onContentKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const search = searchRef.current
    if (!canSearch || !search || event.target === search) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    // Desde la primera opción, flecha arriba vuelve al campo (la lista ya no tiene adónde subir).
    if (event.key === 'ArrowUp' && event.target === items()[0]) {
      event.preventDefault()
      search.focus()
      return
    }
    // Lo que la opción ya atendió (Espacio la elige) no se escribe en el campo.
    if (event.defaultPrevented) return
    // Escribir con el foco en la lista sigue filtrando en el campo.
    if (event.key === 'Backspace' || event.key.length === 1) {
      event.preventDefault()
      setQuery((text) => (event.key === 'Backspace' ? text.slice(0, -1) : text + event.key))
      search.focus()
    }
  }

  // Al abrir, el foco va al campo o a la opción elegida, como en el nativo. Radix
  // pasa `onOpenAutoFocus` a su FocusScope aunque los tipos de DropdownMenu no lo
  // publiquen; select.test.tsx comprueba dónde cae el foco si eso cambia.
  const openFocus = {
    onOpenAutoFocus: (event: Event) => {
      event.preventDefault()
      const selected = listRef.current?.querySelector<HTMLElement>('[role="menuitem"][data-selected]:not([data-disabled])')
      reveal(selected, true)
      if (canSearch) searchRef.current?.focus({ preventScroll: true })
      else (selected ?? items()[0])?.focus({ preventScroll: true })
    },
  } as Record<string, unknown>

  const valueId = `${baseId}-value`
  return (
    <DropdownMenu open={open} onOpenChange={changeOpen}>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          id={id}
          type="button"
          aria-label={label}
          aria-describedby={current ? valueId : undefined}
          // Solo en las barras: ahí el nombre puede ir oculto o recortado.
          title={compact && label ? `${label}: ${current?.label ?? ''}` : undefined}
          data-value={current?.value ?? ''}
          data-testid={testId}
          className={cn('r-select', compact ? 'is-compact' : 'field-input', className)}
        >
          {current?.icon && <span className="r-select-icon">{current.icon}</span>}
          <span id={valueId} className={cn('r-select-label', !current && 'is-placeholder')}>{current?.label ?? placeholder ?? ''}</span>
          <ChevronDown size={14} aria-hidden="true" className="r-select-caret" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        className="r-select-menu"
        style={{ minWidth: 'var(--radix-dropdown-menu-trigger-width)' }}
        onKeyDown={onContentKeyDown}
        {...openFocus}
      >
        {canSearch && (
          <SearchField
            ref={searchRef}
            className="r-select-search"
            label={t('select.search')}
            value={query}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
            onClear={() => setQuery('')}
            onKeyDown={onSearchKeyDown}
          />
        )}
        <div ref={listRef} className="r-select-list">
          {runs.map((run, index) => {
            const rows = run.options.map((option) => {
              const selected = option.value === value
              return (
                <DropdownMenuItem
                  key={option.value}
                  textValue={option.label}
                  disabled={option.disabled}
                  data-selected={selected || undefined}
                  data-value={option.value}
                  onSelect={() => pick(option)}
                >
                  {option.icon && <span className="r-select-icon">{option.icon}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{option.label}</span>
                    {option.detail && <span className="block truncate text-[11px] text-[var(--text-subtle)]">{option.detail}</span>}
                  </span>
                  {option.badge && <span className="r-chip shrink-0" data-tone="warning">{option.badge}</span>}
                  <Check aria-hidden="true" className={cn('r-select-check', !selected && 'invisible')} />
                </DropdownMenuItem>
              )
            })
            if (!run.group) return rows
            const groupId = `${baseId}-group-${index}`
            return (
              <DropdownMenuGroup key={groupId} aria-labelledby={groupId}>
                <DropdownMenuLabel id={groupId} className="r-select-group">{run.group}</DropdownMenuLabel>
                {rows}
              </DropdownMenuGroup>
            )
          })}
          {shown.length === 0 && <p className="r-select-empty" role="status">{t('select.noMatches')}</p>}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
