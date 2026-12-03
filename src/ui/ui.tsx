import type React from 'react'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

/* ----------------------------------------------------------- icone d'interfaccia (tratto singolo, griglia 24) */
const P: Record<string, ReactNode> = {
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  back: <path d="M19 12H5M11 6l-6 6 6 6" />,
  navMin: <path d="M3 4h18v16H3zM9 4v16M16 9l-3 3 3 3" />,
  navMax: <path d="M3 4h18v16H3zM9 4v16M13 9l3 3-3 3" />,
  bell: <path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2ZM10 20h4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  listUl: <path d="M9 6h11M9 12h11M9 18h11M4 5h2v2H4zM4 11h2v2H4zM4 17h2v2H4z" />,
  listOl: <path d="M10 6h10M10 12h10M10 18h10M4 4h1v5M3.5 9h3M3.5 14.5a1.5 1.5 0 1 1 2.6 1L3.5 19h3" />,
  alignL: <path d="M4 3v18M8 7h12M8 15h7" />,
  alignC: <path d="M12 3v18M6 7h12M8 15h8" />,
  alignR: <path d="M20 3v18M4 7h12M9 15h7" />,
  alignT: <path d="M3 4h18M7 8v12M15 8v7" />,
  alignM: <path d="M3 12h18M7 5v14M15 8v8" />,
  alignB: <path d="M3 20h18M7 4v12M15 9v7" />,
  crop: <path d="M7 3v14h14M3 7h14v14" />,
  front: <path d="M5 4h14M12 20V9M7 14l5-5 5 5" />,
  bottom: <path d="M5 20h14M12 4v11M7 10l5 5 5-5" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  trash: <path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />,
  copy: <path d="M8 8h11v11H8zM5 16V5h11" />,
  download: <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />,
  share: <path d="M16 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM16 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM10.6 13.5l2.8 1.8M13.4 6.7l-2.8 1.8" />,
  undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  redo: <path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />,
  comment: <path d="M4 5h16v11H9l-5 4V5Z" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  image: <path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01" />,
  shuffle: <path d="M3 7h4l9 10h5M3 17h4l2.6-3M13.4 10 16 7h5M18 4l3 3-3 3M18 14l3 3-3 3" />,
  refresh: <path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6" />,
  check: <path d="m5 12 5 5 9-10" />,
  user: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0" />,
  history: <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3" />,
  doc: <path d="M6 3h9l4 4v14H6zM14 3v5h5" />,
  compress: <path d="M4 9h16M4 15h16M12 3v4M12 21v-4M9 5l3 2 3-2M9 19l3-2 3 2" />,
  eye: <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />,
}
export function Icon({ name, title }: { name: keyof typeof P | string; title?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden={!title} role={title ? 'img' : undefined}>
      {title && <title>{title}</title>}
      {P[name]}
    </svg>
  )
}

/* ----------------------------------------------------------- finestra */
export function Modal({ title, onClose, children, foot, wide }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`modal${wide ? ' modal--wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal__head">
          <h2>{title}</h2>
          <button className="iconbtn" onClick={onClose} aria-label="Chiudi"><Icon name="close" /></button>
        </div>
        <div className="modal__body">{children}</div>
        {foot && <div className="modal__foot">{foot}</div>}
      </div>
    </div>
  )
}

/* ----------------------------------------------------------- menu a tendina */
export function Menu({ button, children, panelClass = '' }: { button: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode; panelClass?: string }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<React.CSSProperties>({})
  const ref = useRef<HTMLDivElement>(null)
  const up = panelClass.includes('menu__panel--up')
  // il pannello si apre «sopra» la pagina (position: fixed), così non lo taglia nessun contenitore con lo scorrimento
  const place = () => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    setPos(up
      ? { position: 'fixed', left: r.left, bottom: window.innerHeight - r.top + 4, top: 'auto', right: 'auto' }
      : { position: 'fixed', top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right), left: 'auto' })
  }
  useEffect(() => {
    if (!open) return
    place()
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const close = (e: Event) => { if (!(e.target instanceof Node && ref.current?.contains(e.target))) setOpen(false) }
    document.addEventListener('mousedown', h)
    window.addEventListener('keydown', k)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close) }
  }, [open])
  return (
    <div className="menu" ref={ref}>
      {button(open, () => setOpen(o => !o))}
      {open && <div className={`menu__panel ${panelClass}`} style={pos} role="menu">{children(() => setOpen(false))}</div>}
    </div>
  )
}

/* ----------------------------------------------------------- avvisi brevi */
type ToastT = { text: string; err?: boolean } | null
const ToastCtx = createContext<(text: string, err?: boolean) => void>(() => {})
export function ToastProvider({ children }: { children: ReactNode }) {
  const [t, setT] = useState<ToastT>(null)
  const timer = useRef<number>(0)
  const show = useCallback((text: string, err = false) => {
    setT({ text, err })
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setT(null), err ? 7000 : 3500)
  }, [])
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && <div className={`toast${t.err ? ' toast--err' : ''}`} role="status">{t.text}</div>}
    </ToastCtx.Provider>
  )
}
export const useToast = () => useContext(ToastCtx)

export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(s => s[0]!.toUpperCase()).join('')
}

export function Segment<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; l: string; disabled?: boolean }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="oe-segment" role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={String(o.v)} type="button" role="radio" aria-checked={o.v === value} disabled={o.disabled}
          className={`oe-segment__btn${o.v === value ? ' is-active' : ''}`} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  )
}

/* ----------------------------------------------------------- barra di destra ridimensionabile */
const SIDE_KEY = 'imp-side-w', SIDE_DEF = 360, SIDE_MIN = 260, SIDE_MAX = 640
const applySide = (w: number) => document.documentElement.style.setProperty('--side-w', `${w}px`)
try { const w = Number(localStorage.getItem(SIDE_KEY)); if (w) applySide(Math.min(SIDE_MAX, Math.max(SIDE_MIN, w))) } catch { /* niente */ }
/** Maniglia sul bordo sinistro della barra di destra: si trascina per allargarla o restringerla (larghezza
    ricordata per tutte le schermate), doppio clic torna alla larghezza normale. Va dentro il contenitore a griglia. */
export function SideResizer() {
  const set = (w: number) => { w = Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, w))); applySide(w); try { localStorage.setItem(SIDE_KEY, String(w)) } catch { /* niente */ } }
  const cur = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--side-w')) || SIDE_DEF
  const down = (e: React.PointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX, w0 = cur()
    document.body.classList.add('is-resizing')
    const mv = (ev: PointerEvent) => set(w0 + x0 - ev.clientX)
    const up = () => { document.body.classList.remove('is-resizing'); window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up)
  }
  return <div className="side-rs" role="separator" aria-orientation="vertical" aria-label="Larghezza del pannello: trascina, doppio clic per tornare normale" tabIndex={0}
    title="Trascina per allargare o restringere · doppio clic: larghezza normale"
    onPointerDown={down} onDoubleClick={() => set(SIDE_DEF)}
    onKeyDown={e => { if (e.key === 'ArrowLeft') set(cur() + 20); if (e.key === 'ArrowRight') set(cur() - 20) }} />
}
