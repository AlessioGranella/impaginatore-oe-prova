/* Modalità tavola (come Canva): ogni pagina è una tavola fissa con elementi separati.
   Tutto è istantaneo: durante il trascinamento si muove solo l'elemento sullo schermo (nessuna reimpaginazione);
   il documento si aggiorna una volta sola, al rilascio. Aggancio alla griglia del report, al centro pagina
   e ai bordi degli altri elementi, con le guide visibili. Alt disattiva l'aggancio. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, nid } from '../api'
import type { CEl, CPage, Doc, ImageRef, Look, Section } from '../types'
import { TPL_NAMES } from '../pages/Wizard'
import { lookOf } from '../local/regista'
import { CANVAS_V } from '../types'
import { widenSingle } from '../local/widen'
import { FORMATS } from '../local/engine'
import { assetUrl, imageKey, prepareImages } from '../local/images'
import { analyzePhoto } from '../local/photo'
import { Icon, Menu, SideResizer } from '../ui/ui'

const BASE = import.meta.env.BASE_URL
const assetBase = () => new URL(`${BASE}render/`, location.href).href
const PXMM = 96 / 25.4
const LINE = 14 * 25.4 / 72 // una riga di testo in mm
const r2 = (n: number) => Math.round(n * 100) / 100
type Upd = (fn: (d: Doc) => void, coalesce?: string) => void
/** bordi salvati come CSS («border-left:3px solid #…;…») → stile React */
const cssObj = (css?: string) => Object.fromEntries((css || '').split(';').filter(x => x.includes(':')).map(x => { const i = x.indexOf(':'); return [x.slice(0, i).trim().replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase()), x.slice(i + 1).trim()] }))
const PT = 25.4 / 72
/* livelli di testo: gli stessi dei template del report (titolo d'apertura, di sezione, di box, sottotitolo, corpo) */
type Lv = 'p' | 'h1' | 'h2' | 'h3' | 'h4'
const LV: Record<Lv, string> = {
  h1: "font-family:Hedvig;font-weight:400;font-size:58.6667px;line-height:64px;color:#2C2C2C;margin:0 0 12px",
  h2: "font-family:Hedvig;font-weight:400;font-size:37.3333px;line-height:42.6667px;color:#2C2C2C;margin:0 0 10px",
  h3: "font-family:Hedvig;font-weight:400;font-size:18.6667px;line-height:22.6667px;color:#2C2C2C;margin:0 0 8px",
  h4: "font-family:'Atkinson Next';font-weight:500;font-size:14px;line-height:18.6667px;color:#4400B3;margin:0 0 4px",
  p: "font-family:'Atkinson Next';font-weight:400;font-size:12.6667px;line-height:18.6667px;color:#2C2C2C;margin:0 0 9px",
}
const LIST = { ul: 'padding-left:5mm;list-style-type:square', ol: 'padding-left:6mm;list-style-type:decimal' }
const LI = 'margin:0 0 1.4mm'
/** colore e allineamento scelti a mano restano quando si cambia livello (es. testo bianco sulle pagine scure) */
const keep = (css: string, from: HTMLElement | null) => css + (from?.style.color ? `;color:${from.style.color}` : '') + (from?.style.textAlign ? `;text-align:${from.style.textAlign}` : '')
/** trasforma tutto il testo di un elemento in un livello (paragrafo, H1–H4) o in un elenco; di nuovo sullo stesso elenco lo toglie */
function restructure(html: string, to: Lv | 'ul' | 'ol'): string {
  const t = document.createElement('div'); t.innerHTML = html
  let items = Array.from(t.querySelectorAll<HTMLElement>('li'))
  if (!items.length) items = Array.from(t.children).filter(c => /^(P|H[1-6]|DIV|BLOCKQUOTE)$/.test(c.tagName)) as HTMLElement[]
  if (!items.length) items = [t]
  const first = (t.firstElementChild as HTMLElement | null)
  const from = first && /^(UL|OL)$/.test(first.tagName) ? first : (items[0] === t ? null : items[0]!)
  // i segni decorativi catturati (quadratini) non servono più: li disegna l'elenco
  items.forEach(i => i.querySelectorAll('span[contenteditable="false"]').forEach(x => x.remove()))
  const tag = first && first.tagName.toLowerCase() === to && (to === 'ul' || to === 'ol') ? 'p' : to
  if (tag === 'ul' || tag === 'ol') return `<${tag} data-lv="${tag}" style="${keep(LV.p, from)};margin:0;${LIST[tag]}">${items.map(i => `<li style="${LI}">${i.innerHTML}</li>`).join('')}</${tag}>`
  return items.map(i => `<${tag} data-lv="${tag}" style="${keep(LV[tag], from)};padding:0">${i.innerHTML}</${tag}>`).join('')
}
/** mentre si scrive: ai blocchi nuovi (titoli, elenchi, paragrafi creati con Invio) si danno gli stili del report */
function styleBlocks(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, p, ul, ol').forEach(el => {
    let tag = el.tagName.toLowerCase()
    if (tag === 'h5' || tag === 'h6') tag = 'h4'
    if (el.dataset.lv === tag) return
    if (tag === 'p' && !el.dataset.lv && el.getAttribute('style')) return
    const near = el.closest<HTMLElement>('[style*="color"]') ?? null
    const base = tag === 'ul' || tag === 'ol' ? `${keep(LV.p, near)};margin:0;${LIST[tag]}` : `${keep(LV[tag as Lv], near)};padding:0`
    el.setAttribute('style', base); el.dataset.lv = tag
    if (tag === 'ul' || tag === 'ol') el.querySelectorAll<HTMLElement>(':scope > li').forEach(li => li.setAttribute('style', LI))
  })
}
const isLine = (e: CEl) => e.kind === 'rect' && e.shape === 'line'
const vertical = (e: CEl) => e.h > e.w
/** CSS della forma (stesso per la tavola e per il PDF) */
function shapeCss(e: CEl) {
  if (e.shape === 'line') {
    const t = `${r2((e.stroke ?? 1) * PT)}mm ${e.dash ? 'dashed' : 'solid'} ${e.fill ?? '#2C2C2C'}`
    return vertical(e) ? `position:absolute;top:0;bottom:0;left:50%;transform:translateX(-50%);border-left:${t}` : `position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);border-top:${t}`
  }
  return `position:absolute;inset:0;box-sizing:border-box;background:${e.fill ?? 'transparent'};${e.border ?? ''}${e.shape === 'ellipse' ? ';border-radius:50%' : ''}${e.shape === 'triangle' ? ';clip-path:polygon(50% 0,100% 100%,0 100%)' : ''}`
}
const overlaps = (a: CEl, b: CEl) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Ritaglio: la finestra (in pixel della foto originale) per un riquadro w×h mm, come in images.ts */
function cropWin(W: number, H: number, wmm: number, hmm: number, ref: ImageRef) {
  const ar = wmm / hmm
  let cw: number, ch: number
  if (W / H > ar) { cw = H * ar; ch = H } else { cw = W; ch = W / ar }
  const z = Math.min(Math.max(ref.zoom || 1, 0.2), 1)
  cw *= z; ch *= z
  const x = Math.min(Math.max(ref.cx * W - cw / 2, 0), W - cw)
  const y = Math.min(Math.max(ref.cy * H - ch / 2, 0), H - ch)
  return { cw, ch, x, y, s: wmm / cw }
}
/** punto di ritaglio tenuto dentro la foto (così il valore salvato è quello che si vede) */
function clampRef(W: number, H: number, wmm: number, hmm: number, ref: ImageRef): ImageRef {
  const { cw, ch } = cropWin(W, H, wmm, hmm, ref)
  const cx = Math.min(Math.max(ref.cx, cw / 2 / W), 1 - cw / 2 / W)
  const cy = Math.min(Math.max(ref.cy, ch / 2 / H), 1 - ch / 2 / H)
  return { ...ref, cx: Math.round(cx * 1e4) / 1e4, cy: Math.round(cy * 1e4) / 1e4 }
}

/* colori del design system per testi e forme */
const SWATCH = [
  { c: '#4400B3', l: 'Bluette' }, { c: '#270065', l: 'Bluette 900' }, { c: '#B9FF69', l: 'Lime' }, { c: '#EFE5FF', l: 'Lilla' },
  { c: '#2C2C2C', l: 'Testo' }, { c: '#6E6E6E', l: 'Grigio' }, { c: '#F1F1F1', l: 'Grigio chiaro' }, { c: '#FFFFFF', l: 'Bianco' },
]

/** font del report anche nell'editor (stessi nomi usati dagli stili catturati) */
function useReportFonts() {
  useEffect(() => {
    if (document.getElementById('cv-fonts')) return
    const f = `${BASE}render/fonts/`
    const st = document.createElement('style')
    st.id = 'cv-fonts'
    st.textContent = [
      ['Atkinson Next', 'AtkinsonHyperlegibleNext-Regular.ttf', 400], ['Atkinson Next', 'AtkinsonHyperlegibleNext-Medium.ttf', 500],
      ['Atkinson Next', 'AtkinsonHyperlegibleNext-SemiBold.ttf', 600], ['Hedvig', 'HedvigLettersSerif-18pt-Regular.ttf', 400],
      ['Atkinson Mono', 'AtkinsonMono-400.ttf', 400], ['Atkinson Mono', 'AtkinsonMono-500.ttf', 500],
    ].map(([n, u, w]) => `@font-face{font-family:"${n}";src:url(${f}${u});font-weight:${w}}`).join('')
    document.head.appendChild(st)
  }, [])
}

/** indirizzi relativi del render (logos/…, fonts/…) → assoluti */
const absUrls = (html: string) => html.replace(/(src="|url\(&quot;|url\(")(?!blob:|data:|https?:)/g, `$1${assetBase()}`)

/** foto ritagliate a misura per ogni elemento immagine (si ricalcolano quando cambiano misura o ritaglio) */
function useImages(pages: CPage[], ppi = 150) {
  const [urls, setUrls] = useState<Map<string, string>>(new Map())
  const key = useMemo(() => pages.flatMap(p => p.els.filter(e => e.kind === 'img' && e.ref).map(e => imageKey(e.ref!, r2(e.w), r2(e.h)))).join(';'), [pages])
  useEffect(() => {
    let alive = true
    const needs = pages.flatMap(p => p.els.filter(e => e.kind === 'img' && e.ref).map(e => ({ ref: e.ref!, w: r2(e.w), h: r2(e.h) })))
    prepareImages(needs, ppi).then(m => { if (alive) setUrls(m) }).catch(() => {})
    return () => { alive = false }
  }, [key])
  return (e: CEl) => (e.ref ? urls.get(imageKey(e.ref, r2(e.w), r2(e.h))) ?? '' : e.src ? (/^(blob:|data:|https?:)/.test(e.src) ? e.src : `${assetBase()}${e.src}`) : '')
}

/** cambio di template (o soluzione nuova) per la sezione di una pagina: lo esegue l'editor, che rifà solo quelle pagine */
export interface Relayout { sid: string; look?: Look; newpage?: boolean; evid?: boolean; band?: null; regen?: boolean; looks?: Look[] }
const LOOKS: Record<string, { l: string; t: string }> = { colonne: { l: 'Due colonne', t: 'T06' }, largo: { l: 'Colonna unica', t: 'T07' }, numeri: { l: 'Numeri in evidenza', t: 'T05' }, margine: { l: 'Lettera', t: 'T04' } }
/** template del catalogo adatti al contenuto della sezione (il tool non propone mai quelli che non reggono il contenuto) */
function looksFor(s: Section): Look[] {
  if (s.blocks.some(b => b.type === 'sign')) return ['margine']
  const out: Look[] = ['colonne', 'largo']
  if (lookOf(s) === 'numeri' || s.blocks.some(b => b.type === 'table' && b.view === 'kpi')) out.push('numeri')
  return out
}

export default function CanvasEditor({ doc, update, docId, canEdit, toast, onLeave, onRelayout, relaying }: {
  doc: Doc; update: Upd; docId: string; canEdit: boolean; toast: (t: string, err?: boolean) => void; onLeave: () => void
  onRelayout?: (page: number, ch: Relayout) => Promise<number | undefined>; relaying?: string
}) {
  useReportFonts()
  const pages = doc.canvas!.pages
  const F = FORMATS[doc.meta.format as 'a4v' | 'a4o'] ?? FORMATS.a4v
  const [sel, setSelRaw] = useState<{ p: number; id: string } | null>(null)
  const [relSec, setRelSec] = useState<string | null>(null)
  // tavole della versione 4: gli sfondi erano bloccati in automatico, ora tutto nasce modificabile
  // versione 5: testi a una colonna allargati fino al margine destro (niente «scaletta»)
  useEffect(() => {
    const v = doc.canvas?.v
    if ((v !== 4 && v !== 5) || !canEdit) return
    update(d => {
      for (const pg of d.canvas!.pages) {
        if (v === 4) for (const e of pg.els) delete e.locked
        widenSingle(pg.els, pg.w, F.ML, F.MR)
      }
      d.canvas!.v = CANVAS_V
    })
  }, [doc.canvas?.v])
  const [multi, setMulti] = useState<{ p: number; ids: string[] } | null>(null)
  /** selezione di un solo elemento (toglie la selezione multipla) */
  const pick = (s: { p: number; id: string } | null) => { setMulti(null); setSelRaw(s) }
  const [editing, setEditing] = useState<string | null>(null)
  const [zoom, setZoom] = useState(0.9)
  const [crop, setCrop] = useState<{ p: number; id: string; ref: ImageRef; W: number; H: number; box: { x: number; y: number; w: number; h: number } } | null>(null)
  const [guides, setGuides] = useState<{ p: number; v: number[]; h: number[] }>({ p: -1, v: [], h: [] })
  const imgUrl = useImages(pages)
  const scroller = useRef<HTMLDivElement>(null)
  const fileIn = useRef<HTMLInputElement>(null)
  const replaceIn = useRef<HTMLInputElement>(null)
  const curPage = useRef(0)

  // pagina che si sta guardando: lì finiscono titoli, testi, foto e forme aggiunti
  const [, setShown] = useState(0)
  useEffect(() => {
    const sc = scroller.current
    if (!sc) return
    const on = () => {
      const mid = sc.getBoundingClientRect().top + sc.clientHeight / 2
      const ps = Array.from(sc.querySelectorAll<HTMLElement>('.cv-pagewrap'))
      let best = 0, bd = Infinity
      ps.forEach((el, i) => { const r = el.getBoundingClientRect(); const d = mid < r.top ? r.top - mid : mid > r.bottom ? mid - r.bottom : 0; if (d < bd) { bd = d; best = i } })
      if (best !== curPage.current) { curPage.current = best; setShown(best) }
    }
    sc.addEventListener('scroll', on, { passive: true })
    return () => sc.removeEventListener('scroll', on)
  }, [])

  // zoom adatto alla larghezza dell'area
  useEffect(() => {
    const fit = () => { const w = scroller.current?.clientWidth ?? 900; setZoom(Math.max(0.3, Math.min(1.4, (w - 96) / (pages[0]!.w * PXMM)))) }
    fit(); window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit)
  }, [])

  const selEl = sel ? pages[sel.p]?.els.find(e => e.id === sel.id) ?? null : null
  const edit = useCallback((fn: (d: Doc) => void, co?: string) => update(fn, co), [update])
  const setEl = (p: number, id: string, fn: (e: CEl) => void, co?: string) => edit(d => { const e = d.canvas!.pages[p]!.els.find(x => x.id === id); if (e) fn(e) }, co)

  /* ---------------------------------------------------------------- aggancio: griglia, centro pagina, altri elementi */
  const snapLines = (p: number, skip: string) => {
    const pg = pages[p]!
    const colW = (pg.w - F.ML - F.MR - 6 * (F.C2COLS - 1)) / F.C2COLS
    const v = [0, pg.w, F.ML, pg.w - F.MR, pg.w / 2]
    for (let c = 0; c < F.C2COLS; c++) { const x0 = F.ML + c * (colW + 6); v.push(x0, x0 + colW, x0 + colW / 2) }
    const h = [0, pg.h, F.MT, pg.h - F.MB, pg.h / 2]
    for (const e of pg.els) if (e.id !== skip && !e.locked) { v.push(e.x, e.x + e.w, e.x + e.w / 2); h.push(e.y, e.y + e.h, e.y + e.h / 2) }
    return { v, h }
  }
  const snap1 = (vals: number[], lines: number[], th: number) => {
    let best: { d: number; at: number; line: number } | null = null
    vals.forEach((val, i) => { for (const l of lines) { const d = Math.abs(val - l); if (d <= th && (!best || d < best.d)) best = { d, at: i, line: l } } })
    return best as { d: number; at: number; line: number } | null
  }

  /* ---------------------------------------------------------------- trascinare e ridimensionare (diretto sul DOM) */
  const startMove = (ev: React.PointerEvent, p: number, e: CEl, mode: 'move' | string) => {
    if (!canEdit || editing === e.id || crop?.id === e.id) return
    if (crop) finishCrop()
    if (editing) (document.activeElement as HTMLElement | null)?.blur?.()
    ev.stopPropagation()
    const pageEl = (ev.currentTarget as HTMLElement).closest('.cv-page') as HTMLElement
    if (mode === 'move' && ev.shiftKey) { // Maiusc+clic: aggiunge o toglie dalla selezione
      const cur = multi?.p === p ? multi.ids : sel?.p === p ? [sel.id] : []
      const ids = cur.includes(e.id) ? cur.filter(i => i !== e.id) : [...cur, e.id]
      if (ids.length > 1) { setSelRaw(null); setMulti({ p, ids }) } else pick(ids[0] ? { p, id: ids[0] } : null)
      return
    }
    if (mode === 'move' && multi?.p === p && multi.ids.includes(e.id)) { startGroup(ev, p, pageEl); return }
    // elemento bloccato (sfondi): trascinando si disegna il riquadro di selezione, un clic lo seleziona
    const bigEl = e.w >= pages[p]!.w * 0.9 && e.h >= pages[p]!.h * 0.9
    if (mode === 'move' && (e.locked || (bigEl && !(sel?.p === p && sel.id === e.id)))) { startMarquee(ev, p, pageEl, () => pick({ p, id: e.id })); return }
    const wasSel = sel?.p === p && sel.id === e.id && mode === 'move' && ev.detail < 2
    pick({ p, id: e.id })
    const node = pageEl.querySelector<HTMLElement>(`.cv-el[data-id="${e.id}"]`)!
    const x0 = ev.clientX, y0 = ev.clientY
    const s0 = { x: e.x, y: e.y, w: e.w, h: e.h }
    let cur = { ...s0 }
    const { v, h } = snapLines(p, e.id)
    const th = 1.6 / Math.max(0.5, zoom)
    let moved = false
    const mv = (m: PointerEvent) => {
      if (e.locked && mode === 'move') return
      const dx = (m.clientX - x0) / zoom / PXMM, dy = (m.clientY - y0) / zoom / PXMM
      if (!moved && Math.abs(dx) + Math.abs(dy) < 0.6) return
      moved = true
      let { x, y, w, h: hh } = s0
      if (mode === 'move') { x += dx; y += dy } else {
        if (mode.includes('e')) w = Math.max(4, s0.w + dx)
        if (mode.includes('s')) hh = Math.max(3, s0.h + dy)
        if (mode.includes('w')) { w = Math.max(4, s0.w - dx); x = s0.x + s0.w - w }
        if (mode.includes('n')) { hh = Math.max(3, s0.h - dy); y = s0.y + s0.h - hh }
        // angoli: proporzioni bloccate per foto e forme (Maiusc le libera); lati: deformano
        if (mode.length === 2 && (e.kind === 'img' || (e.kind === 'rect' && !isLine(e))) && !m.shiftKey) {
          hh = w * (s0.h / s0.w)
          if (mode.includes('n')) y = s0.y + s0.h - hh
        }
      }
      const gv: number[] = [], gh: number[] = []
      if (!m.altKey) {
        if (mode === 'move') {
          const sx = snap1([x, x + w / 2, x + w], v, th); if (sx) { x += sx.line - [x, x + w / 2, x + w][sx.at]!; gv.push(sx.line) }
          const sy = snap1([y, y + hh / 2, y + hh], h, th)
          if (sy) { y += sy.line - [y, y + hh / 2, y + hh][sy.at]!; gh.push(sy.line) } else if (Math.abs(((y - F.MT) / LINE) - Math.round((y - F.MT) / LINE)) * LINE < th) y = F.MT + Math.round((y - F.MT) / LINE) * LINE
        } else {
          if (mode.includes('e')) { const s = snap1([x + w], v, th); if (s) { w = s.line - x; gv.push(s.line) } }
          if (mode.includes('w')) { const s = snap1([x], v, th); if (s) { w += x - s.line; x = s.line; gv.push(s.line) } }
          if (mode.includes('s')) { const s = snap1([y + hh], h, th); if (s) { hh = s.line - y; gh.push(s.line) } }
          if (mode.includes('n')) { const s = snap1([y], h, th); if (s) { hh += y - s.line; y = s.line; gh.push(s.line) } }
        }
      }
      cur = { x, y, w, h: hh }
      for (const n of [node, pageEl.querySelector<HTMLElement>(`.cv-selbox[data-for="${e.id}"]`)]) if (n) { n.style.left = `${x}mm`; n.style.top = `${y}mm`; n.style.width = `${w}mm`; n.style.height = `${hh}mm` }
      setGuides({ p, v: gv, h: gh })
    }
    const up = () => {
      window.removeEventListener('pointermove', mv)
      setGuides({ p: -1, v: [], h: [] })
      if (moved) setEl(p, e.id, x => { x.x = r2(cur.x); x.y = r2(cur.y); x.w = r2(cur.w); x.h = r2(cur.h) })
      else if (wasSel) {
        // secondo clic su un elemento già selezionato: si passa a quello sotto nello stesso punto (come in Canva/InDesign)
        const r = pageEl.getBoundingClientRect(), mx = (x0 - r.left) / zoom / PXMM, my = (y0 - r.top) / zoom / PXMM
        const els = pages[p]!.els, i = els.findIndex(o => o.id === e.id)
        const at = els.map((o, k) => ({ o, k })).filter(({ o }) => mx >= o.x && mx <= o.x + o.w && my >= o.y && my <= o.y + o.h)
        const below = at.filter(({ k }) => k < i).pop() ?? at[at.length - 1]
        if (below && below.o.id !== e.id) pick({ p, id: below.o.id })
      }
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up, { once: true })
  }

  /* ---------------------------------------------------------------- selezione multipla */
  const mm = (pageEl: HTMLElement, cx: number, cy: number) => { const r = pageEl.getBoundingClientRect(); return { x: (cx - r.left) / zoom / PXMM, y: (cy - r.top) / zoom / PXMM } }
  /** riquadro di selezione: si trascina sulla pagina e si prendono gli elementi che tocca (sfondi bloccati esclusi) */
  function startMarquee(ev: React.PointerEvent, p: number, pageEl: HTMLElement, onTap: () => void) {
    const a = mm(pageEl, ev.clientX, ev.clientY)
    const box = pageEl.querySelector<HTMLElement>('.cv-marquee')!
    let moved = false, b = a
    const mv = (m: PointerEvent) => {
      b = mm(pageEl, m.clientX, m.clientY)
      if (!moved && Math.abs(b.x - a.x) + Math.abs(b.y - a.y) < 1) return
      moved = true
      box.style.display = 'block'
      box.style.left = `${Math.min(a.x, b.x)}mm`; box.style.top = `${Math.min(a.y, b.y)}mm`
      box.style.width = `${Math.abs(b.x - a.x)}mm`; box.style.height = `${Math.abs(b.y - a.y)}mm`
    }
    const up = () => {
      window.removeEventListener('pointermove', mv)
      box.style.display = 'none'
      if (!moved) { onTap(); return }
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y)
      const PW = pages[p]!.w, PH = pages[p]!.h
      const ids = pages[p]!.els.filter(o => !o.locked && !(o.w >= PW * 0.9 && o.h >= PH * 0.9) && o.x < x1 && o.x + o.w > x0 && o.y < y1 && o.y + o.h > y0).map(o => o.id)
      curPage.current = p
      if (ids.length > 1) { setSelRaw(null); setMulti({ p, ids }) } else pick(ids[0] ? { p, id: ids[0] } : null)
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up, { once: true })
  }
  const multiEls = multi ? (pages[multi.p]?.els ?? []).filter(o => multi.ids.includes(o.id)) : []
  const bbox = (els: CEl[]) => {
    const x = Math.min(...els.map(o => o.x)), y = Math.min(...els.map(o => o.y))
    return { x, y, w: Math.max(...els.map(o => o.x + o.w)) - x, h: Math.max(...els.map(o => o.y + o.h)) - y }
  }
  /** trascinamento del gruppo: si muovono tutti insieme, il riquadro del gruppo si aggancia come un elemento solo */
  function startGroup(ev: React.PointerEvent, p: number, pageEl: HTMLElement) {
    if (!multi) return
    const els = multiEls.filter(o => !o.locked), b0 = bbox(multiEls)
    const nodes = els.map(o => [o, pageEl.querySelector<HTMLElement>(`.cv-el[data-id="${o.id}"]`), pageEl.querySelector<HTMLElement>(`.cv-mout[data-for="${o.id}"]`)] as const)
    const gb = pageEl.querySelector<HTMLElement>('.cv-selbox--multi')
    const x0 = ev.clientX, y0 = ev.clientY
    const skip = new Set(multi.ids)
    const { v, h } = snapLines(p, '')
    // le guide degli elementi del gruppo non contano
    const own = new Set<number>(); for (const o of multiEls) for (const n of [o.x, o.x + o.w, o.x + o.w / 2, o.y, o.y + o.h, o.y + o.h / 2]) own.add(n)
    const vv = v.filter(l => !own.has(l)), hh = h.filter(l => !own.has(l))
    const th = 1.6 / Math.max(0.5, zoom)
    let moved = false, dx = 0, dy = 0
    const mv = (m: PointerEvent) => {
      dx = (m.clientX - x0) / zoom / PXMM; dy = (m.clientY - y0) / zoom / PXMM
      if (!moved && Math.abs(dx) + Math.abs(dy) < 0.6) return
      moved = true
      const gv: number[] = [], gh: number[] = []
      if (!m.altKey) {
        const X = b0.x + dx, Y = b0.y + dy
        const sx = snap1([X, X + b0.w / 2, X + b0.w], vv, th); if (sx) { dx += sx.line - [X, X + b0.w / 2, X + b0.w][sx.at]!; gv.push(sx.line) }
        const sy = snap1([Y, Y + b0.h / 2, Y + b0.h], hh, th); if (sy) { dy += sy.line - [Y, Y + b0.h / 2, Y + b0.h][sy.at]!; gh.push(sy.line) }
      }
      for (const [o, n, out] of nodes) for (const el of [n, out]) if (el) { el.style.left = `${o.x + dx}mm`; el.style.top = `${o.y + dy}mm` }
      if (gb) { gb.style.left = `${b0.x + dx}mm`; gb.style.top = `${b0.y + dy}mm` }
      setGuides({ p, v: gv, h: gh })
    }
    const up = () => {
      window.removeEventListener('pointermove', mv)
      setGuides({ p: -1, v: [], h: [] })
      if (moved) edit(d => { for (const o of d.canvas!.pages[p]!.els) if (skip.has(o.id) && !o.locked) { o.x = r2(o.x + dx); o.y = r2(o.y + dy) } })
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up, { once: true })
  }
  const removeMulti = () => { if (!multi) return; const m = multi; edit(d => { const pg = d.canvas!.pages[m.p]!; pg.els = pg.els.filter(o => !m.ids.includes(o.id)) }); setMulti(null) }
  const duplicateMulti = () => {
    if (!multi) return
    const copies = multiEls.map(o => ({ ...JSON.parse(JSON.stringify(o)), id: nid(), x: r2(o.x + 5), y: r2(o.y + 5), locked: false }) as CEl)
    const m = multi
    edit(d => { d.canvas!.pages[m.p]!.els.push(...copies) }); setMulti({ p: m.p, ids: copies.map(c => c.id) })
  }
  const nudgeMulti = (dx: number, dy: number) => { if (!multi) return; const m = multi; edit(d => { for (const o of d.canvas!.pages[m.p]!.els) if (m.ids.includes(o.id) && !o.locked) { o.x = r2(o.x + dx); o.y = r2(o.y + dy) } }, 'nudge-multi') }
  /** allinea gli elementi selezionati al riquadro che li contiene */
  const alignMulti = (a: 'l' | 'c' | 'r' | 't' | 'm' | 'b') => {
    if (!multi) return
    const m = multi, b = bbox(multiEls)
    edit(d => { for (const o of d.canvas!.pages[m.p]!.els) if (m.ids.includes(o.id) && !o.locked) {
      if (a === 'l') o.x = r2(b.x); if (a === 'c') o.x = r2(b.x + b.w / 2 - o.w / 2); if (a === 'r') o.x = r2(b.x + b.w - o.w)
      if (a === 't') o.y = r2(b.y); if (a === 'm') o.y = r2(b.y + b.h / 2 - o.h / 2); if (a === 'b') o.y = r2(b.y + b.h - o.h)
    } })
  }
  const ALIGN = [['l', 'alignL', 'Allinea a sinistra'], ['c', 'alignC', 'Centra in orizzontale'], ['r', 'alignR', 'Allinea a destra'], ['t', 'alignT', 'Allinea in alto'], ['m', 'alignM', 'Centra in verticale'], ['b', 'alignB', 'Allinea in basso']] as const

  /* ---------------------------------------------------------------- testo scritto sulla tavola */
  const commitText = (p: number, id: string, node: HTMLElement) => {
    const inner = node.querySelector('.cv-el__in') as HTMLElement
    styleBlocks(inner)
    const html = inner.innerHTML
    const hmm = r2(Math.max(inner.scrollHeight / PXMM, 3))
    setEl(p, id, e => { e.html = html; if (hmm > e.h) e.h = hmm })
    setEditing(null)
  }

  /* ---------------------------------------------------------------- tastiera: Canc, frecce, ⌘D */
  useEffect(() => {
    const k = (ev: KeyboardEvent) => {
      if (crop && (ev.key === 'Enter' || ev.key === 'Escape')) { ev.preventDefault(); finishCrop(ev.key === 'Escape'); return }
      const t = ev.target as HTMLElement
      if (multi && !editing && canEdit && !t.isContentEditable && !['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) {
        if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); removeMulti() }
        else if (ev.key === 'Escape') setMulti(null)
        else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'd') { ev.preventDefault(); duplicateMulti() }
        else if (ev.key.startsWith('Arrow') && !ev.metaKey && !ev.ctrlKey) {
          ev.preventDefault(); const st = ev.shiftKey ? 5 : 1
          const [dx, dy] = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[ev.key] as number[]
          nudgeMulti(dx!, dy!)
        }
        return
      }
      if (!sel || editing || !canEdit || crop) return
      if (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return
      if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); remove() }
      else if (ev.key === 'Escape') pick(null)
      else if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'd') { ev.preventDefault(); duplicate() }
      else if ((ev.metaKey || ev.ctrlKey) && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
        ev.preventDefault(); order(ev.key === 'ArrowUp' ? (ev.shiftKey ? 'top' : 'up') : (ev.shiftKey ? 'bottom' : 'down'))
      }
      else if (ev.key.startsWith('Arrow')) {
        ev.preventDefault()
        const st = ev.shiftKey ? 5 : 1
        const [dx, dy] = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[ev.key] as number[]
        setEl(sel.p, sel.id, e => { e.x = r2(e.x + dx!); e.y = r2(e.y + dy!) }, `nudge-${sel.id}`)
      }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  /* ---------------------------------------------------------------- comandi */
  const remove = () => { if (!sel) return; if (crop) setCrop(null); edit(d => { const pg = d.canvas!.pages[sel.p]!; pg.els = pg.els.filter(e => e.id !== sel.id) }); pick(null) }
  const duplicate = () => {
    if (!sel || !selEl) return
    const c: CEl = { ...JSON.parse(JSON.stringify(selEl)), id: nid(), x: r2(selEl.x + 5), y: r2(selEl.y + 5), locked: false }
    edit(d => { d.canvas!.pages[sel.p]!.els.push(c) }); pick({ p: sel.p, id: c.id })
  }
  /** ordine dei livelli: avanti/indietro scavalca il primo elemento che si sovrappone davvero (come in Canva) */
  const order = (to: 'up' | 'down' | 'top' | 'bottom') => {
    if (!sel || !selEl) return
    const els0 = pages[sel.p]!.els, i0 = els0.findIndex(e => e.id === sel.id)
    const k = to === 'up' ? els0.findIndex((o, k) => k > i0 && overlaps(o, selEl)) : to === 'down' ? els0.map((o, k) => (k < i0 && overlaps(o, selEl) ? k : -1)).filter(k => k >= 0).pop() ?? -1 : 0
    if ((to === 'up' || to === 'down') && k < 0) { toast(to === 'up' ? 'È già davanti a tutto quello che copre.' : 'È già dietro a tutto quello che lo copre.'); return }
    if ((to === 'top' && i0 === els0.length - 1) || (to === 'bottom' && i0 === 0)) return
    edit(d => {
      const els = d.canvas!.pages[sel.p]!.els, i = els.findIndex(e => e.id === sel.id)
      if (i < 0) return
      const [e] = els.splice(i, 1)
      // dopo lo splice gli indici oltre i scalano di uno
      const j = to === 'top' ? els.length : to === 'bottom' ? 0 : to === 'up' ? k : k
      els.splice(j, 0, e!)
    })
  }

  /* ---------------------------------------------------------------- ritaglio delle foto */
  const startCrop = (p: number, e: CEl) => {
    if (!canEdit || e.kind !== 'img' || !e.ref) return
    const src = assetUrl(e.ref.asset)
    if (!src) { toast('La foto originale non è disponibile per il ritaglio.', true); return }
    const im = new Image()
    im.onload = () => { pick({ p, id: e.id }); setCrop({ p, id: e.id, ref: { ...e.ref! }, W: im.naturalWidth, H: im.naturalHeight, box: { x: e.x, y: e.y, w: e.w, h: e.h } }) }
    im.src = src
  }
  function finishCrop(cancel = false) {
    if (!crop) return
    const c = crop
    setCrop(null)
    if (!cancel) setEl(c.p, c.id, e => { e.ref = { ...c.ref }; e.x = r2(c.box.x); e.y = r2(c.box.y); e.w = r2(c.box.w); e.h = r2(c.box.h) })
  }
  const cropZoom = (val: number) => setCrop(c => {
    if (!c) return c
    const e = c.box
    return { ...c, ref: clampRef(c.W, c.H, e.w, e.h, { ...c.ref, zoom: Math.round(1 / Math.min(5, Math.max(1, val)) * 1000) / 1000 }) }
  })
  const startPan = (ev: React.PointerEvent) => {
    if (!crop) return
    ev.stopPropagation(); ev.preventDefault()
    const c0 = crop, x0 = ev.clientX, y0 = ev.clientY, e = c0.box
    const { s } = cropWin(c0.W, c0.H, e.w, e.h, c0.ref)
    const mv = (m: PointerEvent) => {
      const dx = (m.clientX - x0) / zoom / PXMM / s, dy = (m.clientY - y0) / zoom / PXMM / s // in pixel della foto
      setCrop(c => c && ({ ...c, ref: clampRef(c.W, c.H, e.w, e.h, { ...c.ref, cx: c0.ref.cx - dx / c0.W, cy: c0.ref.cy - dy / c0.H }) }))
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', mv), { once: true })
  }
  /** cornice della foto: i bordi si spostano, la foto resta ferma sulla pagina (stessa scala e posizione) */
  const startFrame = (ev: React.PointerEvent, mode: string) => {
    if (!crop) return
    ev.stopPropagation(); ev.preventDefault()
    const c0 = crop, b0 = c0.box, x0 = ev.clientX, y0 = ev.clientY
    const win = cropWin(c0.W, c0.H, b0.w, b0.h, c0.ref), s = win.s
    const ox = b0.x - win.x * s, oy = b0.y - win.y * s, iw = c0.W * s, ih = c0.H * s // la foto intera sulla pagina, in mm
    const MIN = 5
    const mv = (m: PointerEvent) => {
      const dx = (m.clientX - x0) / zoom / PXMM, dy = (m.clientY - y0) / zoom / PXMM
      let { x, y, w, h } = b0
      if (mode.includes('e')) w = Math.min(Math.max(MIN, b0.w + dx), ox + iw - b0.x)
      if (mode.includes('s')) h = Math.min(Math.max(MIN, b0.h + dy), oy + ih - b0.y)
      if (mode.includes('w')) { x = Math.min(Math.max(b0.x + dx, ox), b0.x + b0.w - MIN); w = b0.x + b0.w - x }
      if (mode.includes('n')) { y = Math.min(Math.max(b0.y + dy, oy), b0.y + b0.h - MIN); h = b0.y + b0.h - y }
      const cw = w / s, ch = h / s
      const full = cropWin(c0.W, c0.H, w, h, { ...c0.ref, zoom: 1 })
      const z = cw / full.cw
      if (z < 0.2) return // oltre 5× non si stringe
      const cx = ((x - ox) / s + cw / 2) / c0.W, cy = ((y - oy) / s + ch / 2) / c0.H
      setCrop(c => c && ({ ...c, box: { x, y, w, h }, ref: { ...c.ref, zoom: Math.min(1, Math.round(z * 1e4) / 1e4), cx: Math.round(cx * 1e4) / 1e4, cy: Math.round(cy * 1e4) / 1e4 } }))
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', mv), { once: true })
  }
  const pageNow = () => curPage.current
  const findSec = (id: string) => { for (const c of doc.chapters) for (const x of c.sections) if (x.id === id) return x; return null }
  const relay = async (ch: Relayout) => {
    if (!onRelayout || relaying) return
    const at = await onRelayout(curPage.current, ch)
    if (at !== undefined) requestAnimationFrame(() => { scroller.current?.querySelectorAll<HTMLElement>('.cv-pagewrap')[at]?.scrollIntoView({ block: 'start' }); curPage.current = at; setShown(at) })
  }
  const add = (kind: 'testo' | 'titolo' | 'rect' | 'ellipse' | 'triangle' | 'line' | 'dash') => {
    const p = pageNow(), pg = pages[p]!
    const id = nid()
    const el: CEl = kind === 'rect' || kind === 'ellipse' || kind === 'triangle'
      ? { id, kind: 'rect', shape: kind, x: F.ML, y: F.MT + 20, w: 40, h: 40, fill: kind === 'rect' ? '#EFE5FF' : '#4400B3' }
      : kind === 'line' || kind === 'dash'
        ? { id, kind: 'rect', shape: 'line', x: F.ML, y: F.MT + 20, w: 84, h: 4, fill: '#4400B3', stroke: 1, dash: kind === 'dash' }
      : kind === 'titolo'
        ? { id, kind: 'text', x: F.ML, y: F.MT + 10, w: pg.w - F.ML - F.MR, h: 14, html: '<h3 style="font-family:Hedvig;font-weight:400;font-size:37.3333px;line-height:42.6667px;color:#2C2C2C;margin:0">Nuovo titolo</h3>' }
        : { id, kind: 'text', x: F.ML, y: F.MT + 30, w: 84, h: 12, html: '<p style="font-family:\'Atkinson Next\';font-size:12.6667px;line-height:18.6667px;color:#2C2C2C;margin:0">Nuovo testo: fai doppio clic per scrivere.</p>' }
    edit(d => { d.canvas!.pages[p]!.els.push(el) }); pick({ p, id })
  }
  const addImage = async (files: FileList | null, replace = false) => {
    const f = files?.[0]
    if (!f) return
    try {
      const fd = new FormData(); fd.append('file', f)
      const a = await api.form<{ id: string }>(`/documents/${docId}/assets`, fd)
      const info = await analyzePhoto(f)
      const ref: ImageRef = { asset: a.id, cx: info.cx, cy: info.cy, zoom: 1 }
      if (replace && sel) { setEl(sel.p, sel.id, e => { e.kind = 'img'; e.ref = ref; delete e.src }); return }
      const p = pageNow(), id = nid(), w = 84
      const h = r2(Math.min(160, w * info.height / info.width))
      edit(d => { d.canvas!.pages[p]!.els.push({ id, kind: 'img', x: F.ML, y: F.MT + 20, w, h, ref }) }); pick({ p, id })
    } catch (e) { toast((e as Error).message, true) }
  }
  const pageOp = (op: 'dup' | 'del' | 'new') => {
    const p = pageNow()
    edit(d => {
      const ps = d.canvas!.pages
      if (op === 'del') { if (ps.length > 1) ps.splice(p, 1) }
      else if (op === 'dup') { const c = JSON.parse(JSON.stringify(ps[p])) as CPage; c.id = nid(); c.els.forEach(e => { e.id = nid() }); ps.splice(p + 1, 0, c) }
      else ps.splice(p + 1, 0, { id: nid(), w: ps[p]!.w, h: ps[p]!.h, bg: '#FFFFFF', els: [] })
    })
    pick(null)
  }
  // stile del testo: colore, dimensione, allineamento (sul frammento con gli stili applicati)
  const textStyle = (fn: (html: string) => string) => { if (sel) setEl(sel.p, sel.id, e => { if (e.html) e.html = fn(e.html) }) }
  const setColor = (c: string) => textStyle(h => h.replace(/(^|[;"\s])color:\s*[^;"]+/g, `$1color:${c}`))
  const scaleText = (k: number) => textStyle(h => h.replace(/(font-size|line-height):\s*([\d.]+)px/g, (_m, p: string, v: string) => `${p}:${r2(Number(v) * k)}px`))
  /** allineamento: a sinistra, al centro, a destra, giustificato con l'ultima riga a sinistra o a destra */
  const setAlign = (a: string, last = 'auto') => textStyle(h => {
    const x = /text-align:/.test(h) ? h.replace(/text-align:\s*[^;"]+/g, `text-align:${a}`) : h.replace(/style="/, `style="text-align:${a};`)
    return /text-align-last:/.test(x) ? x.replace(/text-align-last:\s*[^;"]+/g, `text-align-last:${last}`) : x.replace(/style="/, `style="text-align-last:${last};`)
  })
  const setWeight = (w: number) => textStyle(h => /font-weight:/.test(h) ? h.replace(/font-weight:\s*[^;"]+/g, `font-weight:${w}`) : h.replace(/style="/, `style="font-weight:${w};`))
  /** grassetto, corsivo, colore: sulle parole selezionate mentre si scrive, altrimenti su tutto l'elemento */
  const fmt = (cmd: 'bold' | 'italic') => {
    if (editing) { document.execCommand(cmd); return }
    if (cmd === 'bold') textStyle(h => /font-weight:\s*(6|7)00/.test(h) ? h.replace(/font-weight:\s*[^;"]+/g, 'font-weight:400') : (/font-weight:/.test(h) ? h.replace(/font-weight:\s*[^;"]+/g, 'font-weight:600') : h.replace(/style="/, 'style="font-weight:600;')))
    else textStyle(h => /font-style:\s*italic/.test(h) ? h.replace(/font-style:\s*italic/g, 'font-style:normal') : (/font-style:/.test(h) ? h.replace(/font-style:\s*[^;"]+/g, 'font-style:italic') : h.replace(/style="/, 'style="font-style:italic;')))
  }
  /** dopo un cambio di livello o di dimensione il riquadro si allunga se il testo non ci sta più */
  const fitSoon = (p: number, id: string) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const n = document.querySelector<HTMLElement>(`.cv-el[data-id="${id}"] .cv-el__in`)
    if (!n) return
    const hmm = r2(n.scrollHeight / PXMM)
    if (hmm > (pages[p]?.els.find(x => x.id === id)?.h ?? 0) + 0.3) setEl(p, id, e => { e.h = hmm }, `fit-${id}`)
  }))
  /** dimensione in pt (4–200): su tutto l'elemento scala in proporzione corpo e interlinea; mentre si scrive vale per le parole selezionate */
  const curPt = (html?: string) => { const m = /font-size:\s*([\d.]+)px/.exec(html ?? ''); return m ? Math.round(Number(m[1]) * 0.75 * 10) / 10 : 9.5 }
  const setPt = (pt: number) => {
    if (!sel || !selEl || !Number.isFinite(pt) || pt <= 0) return
    const v = Math.min(200, Math.max(4, pt))
    if (editing) {
      const s = getSelection()
      if (!s || s.isCollapsed) return
      document.execCommand('styleWithCSS', false, 'false')
      document.execCommand('fontSize', false, '7')
      document.querySelectorAll<HTMLElement>('.cv-el.is-editing font[size="7"]').forEach(f => {
        const sp = document.createElement('span'); sp.style.fontSize = `${r2(v / 0.75)}px`; sp.style.lineHeight = '1.25'
        sp.append(...Array.from(f.childNodes)); f.replaceWith(sp)
      })
      return
    }
    scaleText(v / curPt(selEl.html)); fitSoon(sel.p, sel.id)
  }
  const block = (to: Lv | 'ul' | 'ol') => {
    if (!sel) return
    if (editing) {
      if (to === 'ul') document.execCommand('insertUnorderedList')
      else if (to === 'ol') document.execCommand('insertOrderedList')
      else document.execCommand('formatBlock', false, to)
      const n = document.querySelector<HTMLElement>('.cv-el.is-editing .cv-el__in')
      if (n) styleBlocks(n)
      return
    }
    textStyle(h => restructure(h, to)); fitSoon(sel.p, sel.id)
  }
  const color = (c: string) => { if (editing) { document.execCommand('styleWithCSS', false, 'true'); document.execCommand('foreColor', false, c) } else setColor(c) }

  /* ---------------------------------------------------------------- disegno */
  return (
    <div className="cv">
      <div className="cv__main">
        <div className="cv__bar">
          <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => add('titolo')}><Icon name="plus" />Titolo</button>
          <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => add('testo')}><Icon name="plus" />Testo</button>
          <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => fileIn.current?.click()}><Icon name="image" />Immagine</button>
          <Menu button={(_, t) => <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={t}><Icon name="plus" />Forma</button>}>
            {close => <>
              {([['rect', 'Rettangolo', 'quadrato con Maiusc o dagli angoli'], ['ellipse', 'Cerchio', ''], ['triangle', 'Triangolo', ''], ['line', 'Linea continua', ''], ['dash', 'Linea tratteggiata', '']] as const).map(([k, l, h]) => (
                <button key={k} className="menu__item menu__item--row" onClick={() => { close(); add(k) }}>
                  <span className="cv-shapeic" aria-hidden="true"><span style={cssObj(shapeCss({ id: '', kind: 'rect', x: 0, y: 0, w: 20, h: k === 'line' || k === 'dash' ? 4 : 14, shape: k === 'dash' ? 'line' : k, dash: k === 'dash', stroke: 2, fill: '#4400B3' }))} /></span>
                  <span>{l}{h && <small>{h}</small>}</span>
                </button>
              ))}
            </>}
          </Menu>
          <input ref={fileIn} type="file" accept="image/*" hidden onChange={e => { addImage(e.target.files); e.target.value = '' }} />
          <span className="cv__hint">Trascina per spostare · doppio clic per scrivere o ritagliare · ⌘↑ ⌘↓ livelli · Alt senza aggancio · Canc elimina</span>
          <div className="cv__zoom">
            <button className="iconbtn" onClick={() => setZoom(z => Math.max(0.3, r2(z - 0.1)))} aria-label="Riduci">−</button>
            <span>{Math.round(zoom * 100)}%</span>
            <button className="iconbtn" onClick={() => setZoom(z => Math.min(2, r2(z + 0.1)))} aria-label="Ingrandisci">+</button>
          </div>
        </div>
        {(doc.canvas!.v ?? 1) < 4 && (
          <div className="oe-note oe-note--lime cv__old" role="status">
            <span>Queste pagine sono state preparate con una versione precedente del tool: alcuni paragrafi possono risultare sovrapposti e box, linee e testi non sono ancora separati. Rifai l'impaginazione per sistemarle: le modifiche fatte a mano su queste pagine si perdono, ma restano nelle versioni salvate.</span>
            <button className="oe-btn oe-btn--primary oe-btn--sm" disabled={!canEdit} onClick={onLeave}>Rifai le pagine</button>
          </div>
        )}
        <div className="cv__pages" ref={scroller} onPointerDown={() => { (document.activeElement as HTMLElement | null)?.blur?.(); if (crop) finishCrop(); pick(null) }}
          onDragOver={e => { if (Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault() }}
          onDrop={e => { e.preventDefault(); const pg = (e.target as HTMLElement).closest<HTMLElement>('.cv-page'); if (pg) curPage.current = Number(pg.dataset.p); addImage(e.dataTransfer.files) }}>
          {pages.map((pg, p) => (
            <div key={pg.id} className="cv-pagewrap" style={{ width: pg.w * PXMM * zoom, height: pg.h * PXMM * zoom }}>
              <span className="cv-pagenum">{p + 1}</span>
              <div className="cv-page" lang="it" data-p={p} style={{ width: `${pg.w}mm`, height: `${pg.h}mm`, background: pg.bg, transform: `scale(${zoom})` }}
                onPointerDown={e => { e.stopPropagation(); if ((e.target as HTMLElement).closest('.is-editing')) return; (document.activeElement as HTMLElement | null)?.blur?.(); if (crop) finishCrop(); curPage.current = p; if (canEdit) startMarquee(e, p, e.currentTarget, () => pick(null)); else pick(null) }}>
                {pg.els.map(e => {
                  const isSel = sel?.p === p && sel.id === e.id
                  const cropping = crop?.id === e.id
                  const bx = cropping ? crop.box : e
                  const cw = cropping ? cropWin(crop.W, crop.H, bx.w, bx.h, crop.ref) : null
                  const full = cw ? { left: `${-cw.x * cw.s}mm`, top: `${-cw.y * cw.s}mm`, width: `${crop!.W * cw.s}mm`, height: `${crop!.H * cw.s}mm` } : undefined
                  return (
                    <div key={e.id} data-id={e.id} className={`cv-el cv-el--${e.kind}${isSel ? ' is-sel' : ''}${e.locked ? ' is-locked' : ''}${editing === e.id ? ' is-editing' : ''}${cropping ? ' is-cropping' : ''}${e.noHyph ? ' no-hyph' : ''}`}
                      style={{ left: `${bx.x}mm`, top: `${bx.y}mm`, width: `${bx.w}mm`, height: `${bx.h}mm`, opacity: e.opacity ?? undefined }}
                      onPointerDown={ev => startMove(ev, p, e, 'move')}
                      onDoubleClick={ev => {
                        if (e.kind === 'img') { ev.stopPropagation(); if (!cropping) startCrop(p, e); return }
                        if (!canEdit || (e.kind !== 'text' && e.kind !== 'html')) return
                        ev.stopPropagation(); pick({ p, id: e.id }); setEditing(e.id)
                        // il nodo si prende subito (dopo l'evento React lo azzera), poi cursore nel punto cliccato
                        const n = (ev.currentTarget as HTMLElement).querySelector<HTMLElement>('.cv-el__in')
                        const { clientX: cx, clientY: cy } = ev
                        requestAnimationFrame(() => {
                          if (!n) return
                          n.focus()
                          const d = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }
                          const r = d.caretRangeFromPoint?.(cx, cy)
                          if (r && n.contains(r.startContainer)) { const s = getSelection(); s?.removeAllRanges(); s?.addRange(r) }
                        })
                      }}>
                      {cropping ? (
                        <div className="cv-crop" onPointerDown={startPan} onWheel={ev => { ev.stopPropagation(); cropZoom(1 / crop!.ref.zoom * (ev.deltaY < 0 ? 1.06 : 1 / 1.06)) }}>
                          <img className="cv-crop__ghost" src={assetUrl(crop!.ref.asset)} alt="" draggable={false} style={full} />
                          <div className="cv-crop__win"><img src={assetUrl(crop!.ref.asset)} alt="" draggable={false} style={full} /></div>
                        </div>
                      ) : e.kind === 'img' ? (imgUrl(e) ? <img className={`cv-el__img${e.ref ? '' : ' is-graphic'}`} src={imgUrl(e)} alt="" draggable={false} /> : null)
                        : e.kind === 'rect' ? <div style={cssObj(shapeCss(e))} />
                          : <div className="cv-el__in" contentEditable={editing === e.id} suppressContentEditableWarning
                            onBlur={ev => { if (editing === e.id) commitText(p, e.id, ev.currentTarget.parentElement!) }}
                            onKeyDown={ev => {
                              if (ev.key === 'Escape') (ev.currentTarget as HTMLElement).blur()
                              if ((ev.metaKey || ev.ctrlKey) && (ev.key === 'b' || ev.key === 'i')) { ev.preventDefault(); document.execCommand(ev.key === 'b' ? 'bold' : 'italic') }
                            }}
                            dangerouslySetInnerHTML={{ __html: absUrls(e.html ?? '') }} />}
                    </div>
                  )
                })}
                <div className="cv-marquee" />
                {multi?.p === p && multiEls.length > 0 && (() => { const b = bbox(multiEls); return (<>
                  {multiEls.map(o => <div key={o.id} className="cv-mout" data-for={o.id} style={{ left: `${o.x}mm`, top: `${o.y}mm`, width: `${o.w}mm`, height: `${o.h}mm` }} />)}
                  <div className="cv-selbox cv-selbox--multi" style={{ left: `${b.x}mm`, top: `${b.y}mm`, width: `${b.w}mm`, height: `${b.h}mm` }}>
                    {canEdit && (
                      <div className={`cv-quick${b.y < 14 ? ' is-in' : ''}`} style={{ transform: `scale(${1 / zoom})` }} onPointerDown={ev => ev.stopPropagation()}>
                        <span className="cv-quick__lbl">{multiEls.length} elementi</span>
                        {ALIGN.map(([k, ic, l]) => <button key={k} onClick={() => alignMulti(k)} title={l} aria-label={l}><Icon name={ic} /></button>)}
                        <button onClick={duplicateMulti} title="Duplica (⌘D)" aria-label="Duplica"><Icon name="copy" /></button>
                        <button onClick={removeMulti} title="Elimina (Canc)" aria-label="Elimina"><Icon name="trash" /></button>
                      </div>
                    )}
                  </div>
                </>) })()}
                {/* selezione sopra tutto: contorno, maniglie e barra rapida, senza cambiare l'ordine dei livelli */}
                {sel?.p === p && selEl && editing !== selEl.id && (
                  <div className={`cv-selbox${crop?.id === selEl.id ? ' is-crop' : ''}`} data-for={selEl.id} style={crop?.id === selEl.id
                    ? { left: `${crop.box.x}mm`, top: `${crop.box.y}mm`, width: `${crop.box.w}mm`, height: `${crop.box.h}mm` }
                    : { left: `${selEl.x}mm`, top: `${selEl.y}mm`, width: `${selEl.w}mm`, height: `${selEl.h}mm` }}>
                    {canEdit && crop?.id === selEl.id && ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(h => (
                      <span key={h} className={`cv-h cv-h--crop cv-h--${h}`} onPointerDown={ev => startFrame(ev, h)} />
                    ))}
                    {canEdit && !selEl.locked && crop?.id !== selEl.id && (isLine(selEl) ? (vertical(selEl) ? ['n', 's'] : ['e', 'w']) : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']).map(h => (
                      <span key={h} className={`cv-h cv-h--${h}`} onPointerDown={ev => startMove(ev, p, selEl, h)} />
                    ))}
                    {canEdit && (
                      <div className={`cv-quick${selEl.y < 14 ? ' is-in' : ''}`} style={{ transform: `scale(${1 / zoom})` }} onPointerDown={ev => ev.stopPropagation()}>
                        {crop?.id === selEl.id ? (
                          <>
                            <span className="cv-quick__lbl">Trascina la foto · bordi per la cornice · rotella per ingrandire</span>
                            <button onClick={() => finishCrop()} title="Fatto (Invio)"><Icon name="check" />Fatto</button>
                            <button onClick={() => finishCrop(true)} title="Annulla (Esc)"><Icon name="close" /></button>
                          </>
                        ) : (
                          <>
                            {selEl.kind === 'img' && selEl.ref && <button onClick={() => startCrop(sel.p, selEl)} title="Ritaglia (doppio clic)"><Icon name="crop" />Ritaglia</button>}
                            <button onClick={() => order('top')} title="Porta in primo piano (⌘⇧↑)" aria-label="Porta in primo piano"><Icon name="front" /></button>
                            <button onClick={() => order('up')} title="Porta avanti (⌘↑)" aria-label="Porta avanti"><Icon name="up" /></button>
                            <button onClick={() => order('down')} title="Porta indietro (⌘↓)" aria-label="Porta indietro"><Icon name="down" /></button>
                            <button onClick={() => order('bottom')} title="Porta in fondo (⌘⇧↓)" aria-label="Porta in fondo"><Icon name="bottom" /></button>
                            <button onClick={duplicate} title="Duplica (⌘D)" aria-label="Duplica"><Icon name="copy" /></button>
                            <button onClick={remove} title="Elimina (Canc)" aria-label="Elimina"><Icon name="trash" /></button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {guides.p === p && <>{guides.v.map((x, i) => <div key={`v${i}`} className="cv-guide cv-guide--v" style={{ left: `${x}mm` }} />)}{guides.h.map((y, i) => <div key={`h${i}`} className="cv-guide cv-guide--h" style={{ top: `${y}mm` }} />)}</>}
              </div>
            </div>
          ))}
        </div>
      </div>

      <SideResizer />
      <aside className="cv__side">
        {multi && multiEls.length > 1 ? (
          <>
            <div className="insp__head"><span className="insp__crumb">Pagina {multi.p + 1}</span><h2>{multiEls.length} elementi</h2></div>
            <p className="hint">Trascinane uno per spostarli tutti insieme. Maiusc+clic aggiunge o toglie un elemento; frecce per spostarli di 1 mm (5 mm con Maiusc).</p>
            <div className="insp__group"><h3>Allinea</h3>
              <div className="cv-tb" role="toolbar" aria-label="Allinea">
                {ALIGN.map(([k, ic, l]) => <button key={k} className="cv-tb__b" title={l} aria-label={l} onClick={() => alignMulti(k)}><Icon name={ic} /></button>)}
              </div></div>
            {multiEls.some(o => o.kind === 'text' || o.kind === 'html') && (() => {
              const off = multiEls.filter(o => o.kind === 'text' || o.kind === 'html').every(o => o.noHyph)
              const setH = (no: boolean) => { const m = multi; edit(d => { for (const o of d.canvas!.pages[m.p]!.els) if (m.ids.includes(o.id) && (o.kind === 'text' || o.kind === 'html')) { if (no) o.noHyph = true; else delete o.noHyph } }) }
              return (
                <div className="insp__group"><h3>Sillabazione</h3>
                  <div className="oe-segment" role="radiogroup" aria-label="Sillabazione dei testi selezionati">
                    <button className={`oe-segment__btn${!off ? ' is-active' : ''}`} aria-pressed={!off} disabled={!canEdit} onClick={() => setH(false)}>Sì</button>
                    <button className={`oe-segment__btn${off ? ' is-active' : ''}`} aria-pressed={off} disabled={!canEdit} onClick={() => setH(true)}>No</button>
                  </div></div>)
            })()}
            <div className="insp__group"><h3>Opacità</h3>
              <div className="cv-op">
                <input type="range" min="0" max="100" step="1" disabled={!canEdit} aria-label="Opacità degli elementi selezionati" value={Math.round((multiEls[0]?.opacity ?? 1) * 100)}
                  onChange={ev => { const m = multi; const v = Number(ev.target.value) / 100; edit(d => { for (const o of d.canvas!.pages[m.p]!.els) if (m.ids.includes(o.id)) { if (v >= 1) delete o.opacity; else o.opacity = v } }, 'op-multi') }} />
                <span>{Math.round((multiEls[0]?.opacity ?? 1) * 100)}%</span>
              </div></div>
            <div className="insp__group"><h3>Disposizione</h3>
              <div className="insp__actions">
                <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={duplicateMulti}><Icon name="copy" />Duplica</button>
                <button className="oe-btn oe-btn--ghost oe-btn--sm btn-danger" disabled={!canEdit} onClick={removeMulti}><Icon name="trash" />Elimina</button>
              </div></div>
          </>
        ) : selEl && sel ? (
          <>
            <div className="insp__head"><span className="insp__crumb">Pagina {sel.p + 1}</span>
              <h2>{selEl.kind === 'img' ? 'Immagine' : isLine(selEl) ? 'Linea' : selEl.kind === 'rect' ? 'Forma' : selEl.kind === 'text' ? 'Testo' : 'Tabella o elenco'}</h2></div>
            <div className="cv-xywh">
              {(isLine(selEl) ? (['x', 'y', vertical(selEl) ? 'h' : 'w'] as const) : (['x', 'y', 'w', 'h'] as const)).map(k => (
                <label key={k} className="oe-field"><span className="oe-label">{isLine(selEl) && (k === 'w' || k === 'h') ? 'Lunghezza' : { x: 'X', y: 'Y', w: 'Larghezza', h: 'Altezza' }[k]} (mm)</span>
                  <input className="oe-input" type="number" step="1" min="0" disabled={!canEdit} value={selEl[k]}
                    onChange={ev => setEl(sel.p, sel.id, e => { e[k] = r2(Math.max(k === 'x' || k === 'y' ? -999 : 1, Number(ev.target.value) || 0)) }, `xy-${sel.id}-${k}`)} /></label>
              ))}
            </div>
            {(selEl.kind === 'text' || selEl.kind === 'html') && (
              <div className="insp__group">
                <h3>Stile del testo</h3>
                <p className="hint">{editing === selEl.id ? 'Stai scrivendo: grassetto, corsivo e colore valgono per le parole selezionate.' : 'Valgono per tutto il testo dell\'elemento. Doppio clic per scrivere e cambiare solo alcune parole.'}</p>
                <div className="cv-tb" role="toolbar" aria-label="Stile del testo">
                  <button className="cv-tb__b" title="Grassetto (⌘B)" aria-label="Grassetto" onMouseDown={e => e.preventDefault()} onClick={() => fmt('bold')}><b>B</b></button>
                  <button className="cv-tb__b" title="Corsivo (⌘I)" aria-label="Corsivo" onMouseDown={e => e.preventDefault()} onClick={() => fmt('italic')}><i>I</i></button>
                  <span className="cv-tb__sep" />
                  {([['left', 'auto', 'Allinea a sinistra'], ['center', 'auto', 'Allinea al centro'], ['right', 'auto', 'Allinea a destra'],
                    ['justify', 'left', 'Giustifica a sinistra'], ['justify', 'center', 'Giustifica al centro'], ['justify', 'right', 'Giustifica a destra']] as const).map(([a, last, l]) => (
                    <button key={`${a}-${last}`} className="cv-tb__b" title={l} aria-label={l} onMouseDown={e => e.preventDefault()} onClick={() => setAlign(a, last)}>
                      <svg viewBox="0 0 20 20" aria-hidden="true">{[3, 7, 11, 15].map((y, i) => {
                        // giustificato: righe piene, l'ultima corta a sinistra, al centro o a destra
                        const full = a === 'justify' ? i < 3 : i % 2 === 0; const w = full ? 14 : 9
                        const x = a === 'center' || (a === 'justify' && last === 'center') ? 10 - w / 2 : a === 'right' || (a === 'justify' && last === 'right') ? 17 - w : 3
                        return <rect key={y} x={x} y={y} width={w} height="1.8" />
                      })}</svg>
                    </button>
                  ))}
                  <span className="cv-tb__sep" />
                  <button className="cv-tb__b" title="Testo più piccolo" aria-label="Testo più piccolo" onMouseDown={e => e.preventDefault()} onClick={() => { scaleText(1 / 1.1) }}>A−</button>
                  <button className="cv-tb__b" title="Testo più grande" aria-label="Testo più grande" onMouseDown={e => e.preventDefault()} onClick={() => { scaleText(1.1); fitSoon(sel.p, sel.id) }}>A+</button>
                  <span className="cv-tb__sep" />
                  <button className="cv-tb__b" title="Elenco puntato" aria-label="Elenco puntato" onMouseDown={e => e.preventDefault()} onClick={() => block('ul')}><Icon name="listUl" /></button>
                  <button className="cv-tb__b" title="Elenco numerato" aria-label="Elenco numerato" onMouseDown={e => e.preventDefault()} onClick={() => block('ol')}><Icon name="listOl" /></button>
                </div>
                <label className="oe-field"><span className="oe-label">Dimensione (pt)</span>
                  <input key={`${selEl.id}-${curPt(selEl.html)}`} className="oe-input cv-pt" type="number" min="4" max="200" step="0.5" list="cv-pt-list" defaultValue={curPt(selEl.html)} disabled={!canEdit}
                    onKeyDown={e => { if (e.key === 'Enter') setPt(Number((e.target as HTMLInputElement).value)) }}
                    onChange={e => { const n = e.nativeEvent as InputEvent; if (!n.inputType || n.inputType === 'insertReplacementText') setPt(Number(e.target.value)) }}
                    onBlur={e => { const v = Number(e.target.value); if (v !== curPt(selEl.html)) setPt(v) }} />
                  <datalist id="cv-pt-list">{[6, 7, 8, 9, 9.5, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 44, 48, 56, 64, 72, 96, 120, 144, 200].map(v => <option key={v} value={v} />)}</datalist>
                  <span className="hint">Scrivi un valore da 4 a 200 e premi Invio, oppure sceglilo dall'elenco. {editing === selEl.id ? 'Vale per le parole selezionate.' : 'Vale per tutto il testo dell\'elemento.'}</span></label>
                <div className="oe-field"><span className="oe-label">Livello</span>
                  <div className="oe-segment" role="radiogroup" aria-label="Livello del testo">
                    {([['p', 'Testo'], ['h1', 'H1'], ['h2', 'H2'], ['h3', 'H3'], ['h4', 'H4']] as const).map(([k, l]) => (
                      <button key={k} className="oe-segment__btn" title={{ p: 'Testo del report', h1: 'Titolo d\'apertura (44 pt)', h2: 'Titolo di sezione (28 pt)', h3: 'Titolo di box (14 pt)', h4: 'Sottotitolo (10,5 pt, bluette)' }[k]}
                        onMouseDown={e => e.preventDefault()} onClick={() => block(k)}>{l}</button>
                    ))}
                  </div>
                  <span className="hint">{editing === selEl.id ? 'Vale per il paragrafo dove sta il cursore.' : 'Vale per tutto il testo dell\'elemento.'}</span></div>
                <div className="oe-field"><span className="oe-label">Peso del carattere</span>
                  <div className="oe-segment" role="radiogroup" aria-label="Peso del carattere">
                    {[[400, 'Regolare'], [500, 'Medio'], [600, 'Semibold']].map(([w, l]) => (
                      <button key={w} className="oe-segment__btn" onMouseDown={e => e.preventDefault()} onClick={() => setWeight(w as number)}>{l}</button>
                    ))}
                  </div>
                  <span className="hint">Hedvig (titoli) ha un solo peso: Medio e Semibold valgono per Atkinson.</span></div>
                <div className="oe-field"><span className="oe-label">Colore del testo</span>
                  <div className="cv-sw">{SWATCH.map(s => <button key={s.c} title={s.l} aria-label={`Colore ${s.l}`} style={{ background: s.c }} onMouseDown={e => e.preventDefault()} onClick={() => color(s.c)} />)}</div></div>
              </div>
            )}
            {selEl.kind === 'rect' && (
              <div className="insp__group"><h3>{isLine(selEl) ? 'Linea' : 'Forma'}</h3>
                <div className="oe-field"><span className="oe-label">Tipo</span>
                  <div className="oe-segment" role="radiogroup" aria-label="Tipo di forma">
                    {([['rect', 'Rettangolo'], ['ellipse', 'Cerchio'], ['triangle', 'Triangolo'], ['line', 'Linea']] as const).map(([k, l]) => (
                      <button key={k} className={`oe-segment__btn${(selEl.shape ?? 'rect') === k ? ' is-active' : ''}`} aria-pressed={(selEl.shape ?? 'rect') === k} disabled={!canEdit}
                        onClick={() => setEl(sel.p, sel.id, e => {
                          const was = isLine(e)
                          e.shape = k
                          if (k === 'line' && !was) { e.y = r2(e.y + e.h / 2 - 2); e.h = 4; e.stroke ??= 1; if (!e.fill || e.fill === 'transparent') e.fill = '#4400B3' }
                          if (k !== 'line' && was) { const s = Math.max(e.w, e.h, 10); e.y = r2(e.y + e.h / 2 - s / 2); e.w = s; e.h = s }
                        })}>{l}</button>
                    ))}
                  </div></div>
                {isLine(selEl) ? (
                  <>
                    <div className="oe-field"><span className="oe-label">Tratto</span>
                      <div className="oe-segment" role="radiogroup" aria-label="Tratto">
                        <button className={`oe-segment__btn${!selEl.dash ? ' is-active' : ''}`} aria-pressed={!selEl.dash} onClick={() => setEl(sel.p, sel.id, e => { e.dash = false })}>Continuo</button>
                        <button className={`oe-segment__btn${selEl.dash ? ' is-active' : ''}`} aria-pressed={!!selEl.dash} onClick={() => setEl(sel.p, sel.id, e => { e.dash = true })}>Tratteggiato</button>
                      </div></div>
                    <div className="oe-field"><span className="oe-label">Direzione</span>
                      <div className="oe-segment" role="radiogroup" aria-label="Direzione">
                        <button className={`oe-segment__btn${!vertical(selEl) ? ' is-active' : ''}`} aria-pressed={!vertical(selEl)} onClick={() => setEl(sel.p, sel.id, e => { if (vertical(e)) { const L = e.h; e.x = r2(e.x + e.w / 2 - L / 2); e.y = r2(e.y + L / 2 - 2); e.w = L; e.h = 4 } })}>Orizzontale</button>
                        <button className={`oe-segment__btn${vertical(selEl) ? ' is-active' : ''}`} aria-pressed={vertical(selEl)} onClick={() => setEl(sel.p, sel.id, e => { if (!vertical(e)) { const L = e.w; e.x = r2(e.x + L / 2 - 2); e.y = r2(e.y + e.h / 2 - L / 2); e.h = L; e.w = 4 } })}>Verticale</button>
                      </div></div>
                    <label className="oe-field"><span className="oe-label">Spessore (pt)</span>
                      <input className="oe-input" type="number" min="0.25" max="20" step="0.25" value={selEl.stroke ?? 1} onChange={ev => setEl(sel.p, sel.id, e => { e.stroke = Math.max(0.25, Math.min(20, Number(ev.target.value) || 1)) }, `st-${sel.id}`)} /></label>
                    <p className="hint">Tira le maniglie alle estremità per allungarla o accorciarla, oppure scrivi la lunghezza qui sopra.</p>
                  </>
                ) : <p className="hint">Dagli angoli la forma si ingrandisce in proporzione (Maiusc per deformarla); dai lati cambia solo larghezza o altezza. Le misure esatte sono qui sopra.</p>}
                <h3>Colore</h3>
                <div className="cv-sw">{SWATCH.map(s => <button key={s.c} title={s.l} aria-label={`Colore ${s.l}`} style={{ background: s.c }} onClick={() => setEl(sel.p, sel.id, e => { e.fill = s.c })} />)}</div></div>
            )}
            {selEl.kind === 'img' && (
              <div className="insp__group"><h3>Immagine</h3>
                {crop?.id === selEl.id ? (
                  <>
                    <p className="hint">Trascina la foto dentro la cornice per scegliere l'inquadratura. Tira le maniglie per ritagliare la cornice: la foto resta ferma. Ingrandisci con il cursore o con la rotella. Invio conferma, Esc annulla.</p>
                    <label className="oe-field"><span className="oe-label">Ingrandimento</span>
                      <input type="range" min="1" max="5" step="0.05" value={1 / crop.ref.zoom} onChange={ev => cropZoom(Number(ev.target.value))} aria-label="Ingrandimento del ritaglio" /></label>
                    <div className="insp__actions">
                      <button className="oe-btn oe-btn--primary oe-btn--sm" onClick={() => finishCrop()}><Icon name="check" />Fatto</button>
                      <button className="oe-btn oe-btn--ghost oe-btn--sm" onClick={() => setCrop(c => c && ({ ...c, ref: { ...c.ref, zoom: 1, cx: 0.5, cy: 0.5 } }))}>Foto intera</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="hint">Doppio clic sulla foto (o «Ritaglia») per scegliere l'inquadratura. Dagli angoli la cornice si ingrandisce in proporzione (Maiusc per deformarla).</p>
                    <div className="insp__actions">
                      {selEl.ref && <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => startCrop(sel.p, selEl)}><Icon name="crop" />Ritaglia</button>}
                      <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => replaceIn.current?.click()}><Icon name="image" />Sostituisci</button>
                    </div>
                  </>
                )}
                <input ref={replaceIn} type="file" accept="image/*" hidden onChange={e => { addImage(e.target.files, true); e.target.value = '' }} />
              </div>
            )}
            {(selEl.kind === 'text' || selEl.kind === 'html') && (
              <div className="insp__group"><h3>Sillabazione</h3>
                <div className="oe-segment" role="radiogroup" aria-label="Sillabazione del testo">
                  <button className={`oe-segment__btn${!selEl.noHyph ? ' is-active' : ''}`} aria-pressed={!selEl.noHyph} disabled={!canEdit} onClick={() => setEl(sel.p, sel.id, e => { delete e.noHyph })}>Sì</button>
                  <button className={`oe-segment__btn${selEl.noHyph ? ' is-active' : ''}`} aria-pressed={!!selEl.noHyph} disabled={!canEdit} onClick={() => setEl(sel.p, sel.id, e => { e.noHyph = true })}>No</button>
                </div>
                <span className="hint">Con «No» le parole non si spezzano più a fine riga.</span></div>
            )}
            <div className="insp__group"><h3>Opacità</h3>
              <div className="cv-op">
                <input type="range" min="0" max="100" step="1" disabled={!canEdit} aria-label="Opacità" value={Math.round((selEl.opacity ?? 1) * 100)}
                  onChange={ev => setEl(sel.p, sel.id, e => { const v = Number(ev.target.value) / 100; if (v >= 1) delete e.opacity; else e.opacity = v }, `op-${sel.id}`)} />
                <input className="oe-input" type="number" min="0" max="100" disabled={!canEdit} aria-label="Opacità in percentuale" value={Math.round((selEl.opacity ?? 1) * 100)}
                  onChange={ev => setEl(sel.p, sel.id, e => { const v = Math.min(100, Math.max(0, Number(ev.target.value) || 0)) / 100; if (v >= 1) delete e.opacity; else e.opacity = v }, `op-${sel.id}`)} /><span>%</span>
              </div></div>
            <div className="insp__group"><h3>Disposizione</h3>
              <div className="insp__actions">
                <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={!canEdit} onClick={() => order('top')}><Icon name="front" />In primo piano</button>
                <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={!canEdit} onClick={() => order('up')}><Icon name="up" />Avanti</button>
                <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={!canEdit} onClick={() => order('down')}><Icon name="down" />Indietro</button>
                <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={!canEdit} onClick={() => order('bottom')}><Icon name="bottom" />In fondo</button>
              </div>
              <div className="insp__actions">
                <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={duplicate}><Icon name="copy" />Duplica</button>
                <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => setEl(sel.p, sel.id, e => { e.locked = !e.locked })}>{selEl.locked ? 'Sblocca' : 'Blocca'}</button>
                <button className="oe-btn oe-btn--ghost oe-btn--sm btn-danger" disabled={!canEdit} onClick={remove}><Icon name="trash" />Elimina</button>
              </div>
              {selEl.locked && <p className="hint">Elemento bloccato: sbloccalo per spostarlo o ridimensionarlo.</p>}
              {selEl.w >= pages[sel.p]!.w * 0.9 && selEl.h >= pages[sel.p]!.h * 0.9 && <p className="hint">Elemento a tutta pagina: ora che è selezionato puoi trascinarlo e ridimensionarlo. Se trascini su uno sfondo non selezionato, disegni il riquadro di selezione.</p>}
              <p className="hint">Clicca di nuovo nello stesso punto per selezionare l'elemento che sta sotto.</p>
            </div>
          </>
        ) : (
          <>
            <div className="insp__head"><span className="insp__crumb">Pagina selezionata</span><h2>Pagina {curPage.current + 1}</h2></div>
            <p className="hint">Clicca un elemento per selezionarlo. Puoi aggiungere titoli, testi, immagini e forme dalla barra in alto, oppure trascinare una foto dal computer sulla pagina.</p>
            <div className="insp__group"><h3>Pagina</h3>
              <div className="insp__actions">
                <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => pageOp('dup')}><Icon name="copy" />Duplica pagina</button>
                <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => pageOp('new')}><Icon name="plus" />Pagina vuota dopo</button>
                <button className="oe-btn oe-btn--ghost oe-btn--sm btn-danger" disabled={!canEdit || pages.length < 2} onClick={() => { if (confirm(`Eliminare la pagina ${curPage.current + 1}?`)) pageOp('del') }}><Icon name="trash" />Elimina pagina</button>
              </div>
              <div className="cv-sw">{SWATCH.map(s => <button key={s.c} title={`Fondo ${s.l}`} aria-label={`Fondo ${s.l}`} style={{ background: s.c }} onClick={() => edit(d => { d.canvas!.pages[curPage.current]!.bg = s.c })} />)}</div>
              <span className="hint">Colore di fondo della pagina.</span>
            </div>
            {(() => {
              const txt = pages.flatMap(pp => pp.els.filter(o => o.kind === 'text' || o.kind === 'html'))
              const off = txt.length > 0 && txt.every(o => o.noHyph)
              const setAll = (no: boolean) => edit(d => { for (const pp of d.canvas!.pages) for (const o of pp.els) if (o.kind === 'text' || o.kind === 'html') { if (no) o.noHyph = true; else delete o.noHyph } })
              return (
                <div className="insp__group"><h3>Sillabazione in tutto il documento</h3>
                  <div className="oe-segment" role="radiogroup" aria-label="Sillabazione in tutto il documento">
                    <button className={`oe-segment__btn${!off ? ' is-active' : ''}`} aria-pressed={!off} disabled={!canEdit} onClick={() => setAll(false)}>Sì</button>
                    <button className={`oe-segment__btn${off ? ' is-active' : ''}`} aria-pressed={off} disabled={!canEdit} onClick={() => setAll(true)}>No</button>
                  </div>
                  <span className="hint">Vale per tutti i testi. Per un testo solo selezionalo e usa «Sillabazione» nel pannello.</span></div>)
            })()}
            {onRelayout && (() => {
              const pg = pages[curPage.current]
              if (!pg) return null
              const secs = (pg.sec ?? []).map(findSec).filter((x): x is Section => !!x)
              const tpl = pg.tpl ? `${pg.tpl} · ${TPL_NAMES[pg.tpl] ?? ''}` : ''
              if (!secs.length) return (
                <div className="insp__group"><h3>Template della pagina</h3>
                  {tpl && <p><span className="oe-tag-chip">{pg.tpl}</span> {TPL_NAMES[pg.tpl!]}</p>}
                  <p className="hint">{pg.sec ? 'Copertina, sommario, aperture di capitolo e retro hanno un solo template: si modificano direttamente sulla pagina.' : 'Pagine preparate con una versione precedente: usa «Rifai le pagine» in alto per poter cambiare il template.'}</p>
                </div>)
              const s = secs.find(x => x.id === relSec) ?? secs[secs.length - 1]!
              const looks = looksFor(s), cur = lookOf(s), busy = !!relaying || !canEdit
              return (
                <div className="insp__group"><h3>Template della pagina</h3>
                  {tpl && <p><span className="oe-tag-chip">{pg.tpl}</span> {TPL_NAMES[pg.tpl!]}</p>}
                  {secs.length > 1 && (
                    <label className="oe-field"><span className="oe-label">Sezione</span>
                      <select className="oe-select" value={s.id} onChange={e => setRelSec(e.target.value)}>{secs.map(x => <option key={x.id} value={x.id}>{x.title || 'Senza titolo'}</option>)}</select></label>
                  )}
                  <div className="oe-field"><span className="oe-label">Disposizione</span>
                    <div className="oe-segment" role="radiogroup" aria-label="Template della sezione">
                      {looks.map(l => <button key={l} className={`oe-segment__btn${cur === l ? ' is-active' : ''}`} aria-pressed={cur === l} disabled={busy} title={LOOKS[l]!.t} onClick={() => { if (cur !== l) relay({ sid: s.id, look: l }) }}>{LOOKS[l]!.l}</button>)}
                    </div></div>
                  <div className="oe-field"><span className="oe-label">Inizio della sezione</span>
                    <div className="oe-segment" role="radiogroup" aria-label="Inizio della sezione">
                      <button className={`oe-segment__btn${!s.layout.newpage ? ' is-active' : ''}`} aria-pressed={!s.layout.newpage} disabled={busy} title="T08: la sezione parte a metà pagina" onClick={() => { if (s.layout.newpage) relay({ sid: s.id, newpage: false }) }}>Di seguito</button>
                      <button className={`oe-segment__btn${s.layout.newpage ? ' is-active' : ''}`} aria-pressed={!!s.layout.newpage} disabled={busy} title="T06/T07: la sezione parte su una pagina nuova" onClick={() => { if (!s.layout.newpage) relay({ sid: s.id, newpage: true }) }}>Pagina nuova</button>
                    </div></div>
                  {cur !== 'margine' && cur !== 'numeri' && (
                    <div className="oe-field"><span className="oe-label">Box lilla di evidenza</span>
                      <div className="oe-segment" role="radiogroup" aria-label="Box lilla">
                        <button className={`oe-segment__btn${s.layout.evid?.length ? ' is-active' : ''}`} disabled={busy} onClick={() => { if (!s.layout.evid?.length) relay({ sid: s.id, evid: true }) }}>Sì</button>
                        <button className={`oe-segment__btn${!s.layout.evid?.length ? ' is-active' : ''}`} disabled={busy} onClick={() => { if (s.layout.evid?.length) relay({ sid: s.id, evid: false }) }}>No</button>
                      </div></div>
                  )}
                  {s.layout.band && <div><button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={busy} onClick={() => relay({ sid: s.id, band: null })}>Togli la foto di chiusura (T10)</button></div>}
                  <div><button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={busy} onClick={() => relay({ sid: s.id, regen: true, looks })}><Icon name="shuffle" />Rigenera la pagina</button></div>
                  <p className="hint">{relaying || 'Il tool rifà solo le pagine di questa sezione fino alla fine del capitolo, con i template del catalogo. Le modifiche a mano su quelle pagine si perdono (⌘Z per tornare indietro); il resto del documento non cambia.'}</p>
                </div>)
            })()}
            <div className="insp__group"><h3>Impaginazione automatica</h3>
              <p className="hint">Il tool rifà l'impaginazione dal contenuto (template e controllo da designer) e ti restituisce le pagine da modificare. Le modifiche fatte sulle pagine si perdono, ma restano nelle versioni salvate.</p>
              <div><button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={!canEdit} onClick={onLeave}>Rifai l'impaginazione automatica</button></div>
            </div>
          </>
        )}
      </aside>
    </div>
  )
}

/** PDF della modalità tavola: le tavole a grandezza reale in un iframe, poi la stampa del browser */
export async function printCanvas(doc: Doc, ppi = 300) {
  const pages = doc.canvas!.pages
  const needs = pages.flatMap(p => p.els.filter(e => e.kind === 'img' && e.ref).map(e => ({ ref: e.ref!, w: r2(e.w), h: r2(e.h) })))
  const urls = await prepareImages(needs, ppi)
  const url = (e: CEl) => (e.ref ? urls.get(imageKey(e.ref, r2(e.w), r2(e.h))) ?? '' : e.src ? (/^(blob:|data:|https?:)/.test(e.src) ? e.src : `${assetBase()}${e.src}`) : '')
  const f = `${assetBase()}fonts/`
  const css = `@page{size:${pages[0]!.w}mm ${pages[0]!.h}mm;margin:0}html,body{margin:0}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
@font-face{font-family:"Atkinson Next";src:url(${f}AtkinsonHyperlegibleNext-Regular.ttf);font-weight:400}@font-face{font-family:"Atkinson Next";src:url(${f}AtkinsonHyperlegibleNext-Medium.ttf);font-weight:500}
@font-face{font-family:"Atkinson Next";src:url(${f}AtkinsonHyperlegibleNext-SemiBold.ttf);font-weight:600}@font-face{font-family:"Hedvig";src:url(${f}HedvigLettersSerif-18pt-Regular.ttf)}
@font-face{font-family:"Atkinson Mono";src:url(${f}AtkinsonMono-400.ttf);font-weight:400}@font-face{font-family:"Atkinson Mono";src:url(${f}AtkinsonMono-500.ttf);font-weight:500}
.pg{position:relative;overflow:hidden;break-after:page}li::marker{color:#4400B3}ol>li::marker{font-family:'Atkinson Mono';font-weight:500}.el{position:absolute;overflow:visible}.el.nh,.el.nh *{hyphens:manual!important;-webkit-hyphens:manual!important}.el img.f{width:100%;height:100%;object-fit:cover;display:block}`
  const body = pages.map(p => `<div class="pg" style="width:${p.w}mm;height:${p.h}mm;background:${p.bg}">${p.els.map(e =>
    `<div class="el${e.noHyph ? ' nh' : ''}" style="left:${e.x}mm;top:${e.y}mm;width:${e.w}mm;height:${e.h}mm;${e.opacity != null ? `opacity:${e.opacity};` : ''}">${e.kind === 'img' ? `<img class="f" src="${url(e)}"${e.ref ? '' : ' style="object-fit:contain"'}>` : e.kind === 'rect' ? `<div style="${shapeCss(e).replace(/"/g, "'")}"></div>` : absUrls(e.html ?? '')}</div>`).join('')}</div>`).join('')
  const fr = document.createElement('iframe')
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0'
  document.body.appendChild(fr)
  const w = fr.contentWindow!
  w.document.open(); w.document.write(`<!doctype html><html lang="it"><head><meta charset="utf-8"><title>${(doc.meta.title || 'Documento').replace(/</g, '')}</title><style>${css}</style></head><body>${body}</body></html>`); w.document.close()
  await w.document.fonts.ready.catch(() => {})
  await new Promise(r => setTimeout(r, 600))
  w.focus(); w.print()
  setTimeout(() => fr.remove(), 60000)
}
