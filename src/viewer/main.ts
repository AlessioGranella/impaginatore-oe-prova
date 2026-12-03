/* Visualizzatore delle pagine (dentro un iframe, così gli stili del documento e quelli dell'app non si mescolano).
   Impagina con Vivliostyle, gestisce clic, selezione, segnaposto dei commenti, avvisi e stampa in PDF.
   L'editor lo comanda con window.imp (stessa origine). */
import { widenSingle } from '../local/widen'
import { CoreViewer, ReadyState } from '@vivliostyle/core'

export interface SectionInfo { id: string; title: string; blocks: string[]; tight: number }
export interface Warn { section: string; title: string; page: number; fill: number; tight: number; kind?: 'vuota' | 'lunga' }
export interface Pin { blockId: string; count: number; threadId: string }
export interface Mark { threadId: string; blockId: string; quote: string }
export interface Anchor { bid: string | null; page: number; y: number }
/** Una pagina impaginata: template del catalogo (T01–T15), riempimento e difetti trovati dal controllo. */
export interface PageInfo { n: number; tpl: string; fill: number; sections: string[]; issues: string[] }
export interface TextSel { bid: string; quote: string; x: number; y: number; w: number; h: number }
export interface ViewerApi {
  render(html: string, opts: { sections: SectionInfo[]; contentTop: number; contentH: number; spread: boolean; anchor: Anchor | null; overflow?: boolean }): Promise<{ pages: number; warnings: Warn[]; ms: number; info: PageInfo[]; fix: FreeFix[] }>
  select(id: string | null, scroll: boolean): void
  pins(p: Pin[]): void
  marks(m: Mark[]): void
  /** testo nuovo di un blocco, scritto subito nella pagina (senza reimpaginare): false se il blocco è spezzato o assente */
  patch(bid: string, html: string): boolean
  anchor(): Anchor | null
  restore(a: Anchor | null): void
  print(): void
  /** template e controlli dell'ultima impaginazione */
  info(): PageInfo[]
  onPick?: (id: string) => void
  onPin?: (threadId: string) => void
  onTextSel?: (s: TextSel | null) => void
  /** «Modifica con un prompt» sulla pagina: numero di pagina e oggetti del documento che ci stanno */
  onPagePrompt?: (p: PagePrompt) => void
  /** mostra il pulsante «Modifica con un prompt» sulle pagine */
  pageButtons(on: boolean): void
  /** ritocchi a mano: maniglia «Sposta» sui componenti e aggancio tra i blocchi */
  moveMode(on: boolean): void
  onMoveBlock?: (bid: string, target: string, where: 'before' | 'after') => void
  /** foto trascinate dal computer sulla pagina: si inseriscono nel punto di aggancio */
  onDropFiles?: (files: File[], target: string, where: 'before' | 'after') => void
  /** come in Canva: posizione libera sulla pagina, larghezza, testo scritto sulla pagina, eliminazione */
  onPlaceBlock?: (bid: string, free: { anchor: string; dx: number; dy: number; w: number; pg: number; x: number; y: number }) => void
  /** copertina, aperture, retro: spostamento (mm) da sommare a quello che l'elemento ha già */
  onPlaceDecor?: (key: string, ddx: number, ddy: number) => void
  onResizeBlock?: (bid: string, wmm: number, free: boolean) => void
  onInlineEdit?: (bid: string, html: string) => void
  onDeleteBlock?: (bid: string) => void
  /** griglia del formato (mm), per l'aggancio */
  setGrid(g: Grid): void
  /** modalità tavola: ogni pagina impaginata diventa una tavola con elementi separati (mm, stili applicati) */
  capture(refs: Record<string, ImageRefLite>, base: string): CapPage[]
}
/** correzione di un elemento libero finito fuori dal punto voluto (dopo che il testo si è riassestato) */
export interface FreeFix { bid: string; ddx: number; ddy: number }
export interface ImageRefLite { asset: string; cx: number; cy: number; zoom: number }
export interface CapEl { kind: 'text' | 'html' | 'img' | 'rect'; x: number; y: number; w: number; h: number; html?: string; ref?: ImageRefLite; src?: string; locked?: boolean; fill?: string; border?: string }
export interface CapPage { w: number; h: number; bg: string; els: CapEl[]; tpl?: string; sec?: string[] }
export interface Grid { PW: number; PH: number; ML: number; MR: number; MT: number; MB: number; cols: number; gut: number }
export interface PagePrompt { n: number; tpl: string; ids: string[]; titles: string[] }

const vp = document.getElementById('vp')!
const viewer = new CoreViewer({ viewportElement: vp, window }, { renderAllPages: true, autoResize: false, pageViewMode: 'singlePage' as never, fitToScreen: false, zoom: 1 })
let readyResolve: (() => void) | null = null
let errors: string[] = []
viewer.addListener('readystatechange', () => { if (viewer.readyState === ReadyState.COMPLETE) readyResolve?.() })
viewer.addListener('error', e => { errors.push(String((e as { content?: { message?: string } }).content?.message ?? 'errore')) })

let lastUrl = ''
let lastInfo: PageInfo[] = []
let pageBtns = false
let moveOn = false
let grid: Grid = { PW: 210, PH: 297, ML: 18, MR: 18, MT: 22, MB: 26, cols: 2, gut: 6 }
const PXMM = 96 / 25.4 // pixel della pagina per millimetro
let selId: string | null = null
let pinList: Pin[] = []
let markList: Mark[] = []
let markRanges: { range: Range; threadId: string }[] = []
const pages = () => Array.from(document.querySelectorAll<HTMLElement>('[data-vivliostyle-page-container]'))

/** Dispone le pagine in colonna (o due per riga) e adatta l'ingrandimento alla larghezza.
    Le pagine stanno in una griglia CSS dentro il contenitore di Vivliostyle. */
let spreadMode = false
function layoutPages(spread: boolean) {
  spreadMode = spread
  const box = document.querySelector<HTMLElement>('[data-vivliostyle-outer-zoom-box]')
  const sc = document.querySelector<HTMLElement>('[data-vivliostyle-spread-container]')
  const ps = pages()
  if (!box || !sc || !ps.length) return
  vp.style.zoom = '1'
  // misure misurate sul campo: la griglia lavora nelle stesse unità di offsetWidth delle pagine
  const pw = ps[0]!.offsetWidth, ph = ps[0]!.offsetHeight, gap = 24
  const cols = spread ? 2 : 1
  const rows = Math.ceil(ps.length / cols)
  const set = (el: HTMLElement, p: string, v: string) => el.style.setProperty(p, v, 'important')
  set(sc, 'transform-origin', '0 0')
  set(sc, 'width', `${cols * pw + (cols - 1) * gap}px`)
  set(sc, 'height', 'auto')
  set(sc, 'grid-template-columns', `repeat(${cols}, ${pw}px)`)
  set(sc, 'gap', `${gap}px`)
  const W = cols * pw + (cols - 1) * gap, H = rows * ph + (rows - 1) * gap
  set(box, 'width', `${W}px`)
  set(box, 'height', `${H}px`)
  const avail = window.innerWidth - 48
  const z = Math.min(1.6, Math.max(0.2, (spread ? avail : Math.min(avail, 900)) / W))
  vp.style.zoom = String(z)
}
const fitZoom = layoutPages

/** Disposizione per la stampa: si tolgono griglia, spazi e ingrandimento (restano le regole di Vivliostyle). */
function printLayout() {
  const box = document.querySelector<HTMLElement>('[data-vivliostyle-outer-zoom-box]')
  const sc = document.querySelector<HTMLElement>('[data-vivliostyle-spread-container]')
  vp.style.zoom = '1'
  for (const p of ['gap', 'grid-template-columns', 'width', 'height']) sc?.style.removeProperty(p)
  for (const p of ['width', 'height']) box?.style.removeProperty(p)
  document.body.classList.add('printing')
}
window.addEventListener('afterprint', () => document.body.classList.remove('printing'))
window.addEventListener('resize', () => { layoutPages(spreadMode); decorate() })

const api: ViewerApi = {
  async render(html, opts) {
    const t0 = performance.now()
    errors = []
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }))
    const done = new Promise<void>(r => { readyResolve = r })
    // l'impaginazione si fa sempre a ingrandimento 1: Vivliostyle misura le colonne delle tabelle divise tra
    // due pagine sullo schermo, e con lo zoom dell'anteprima le scriverebbe più larghe della pagina
    vp.style.zoom = '1'
    viewer.loadDocument({ url })
    await done
    await settle()
    if (lastUrl) URL.revokeObjectURL(lastUrl)
    lastUrl = url
    layoutPages(opts.spread)
    decorate()
    if (opts.anchor) restoreAnchor(opts.anchor)
    if (errors.length) console.warn('vivliostyle', errors)
    lastInfo = opts.overflow ? [] : pageInfo(opts.contentTop, opts.contentH)
    const fix = freeFixes()
    return { fix, pages: pages().length, warnings: opts.overflow ? overflowWarnings(opts.sections) : warnings(opts.sections, opts.contentTop, opts.contentH), ms: Math.round(performance.now() - t0), info: lastInfo }
  },
  select(id, scroll) {
    selId = id
    document.querySelectorAll('.imp-sel').forEach(e => e.classList.remove('imp-sel'))
    if (!id) { knob?.remove(); knob = null; return }
    const els = Array.from(document.querySelectorAll<HTMLElement>(`[data-vivliostyle-page-container] [data-bid="${CSS.escape(id)}"]`))
    els.forEach(e => e.classList.add('imp-sel'))
    showKnob()
    if (scroll && els[0]) {
      const r = els[0].getBoundingClientRect()
      if (r.top < 40 || r.top > window.innerHeight - 80) els[0].scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
  },
  pins(p) { pinList = p; decorate() },
  marks(m) { markList = m; paintMarks() },
  patch(bid, html) {
    const els = document.querySelectorAll<HTMLElement>(`[data-vivliostyle-page-container] [data-bid="${CSS.escape(bid)}"]`)
    if (els.length !== 1) return false
    const el = els[0]!
    if (!/^(P|H4|BLOCKQUOTE|DIV)$/.test(el.tagName) || el.querySelector('[data-bid], img, table')) return false
    el.innerHTML = html
    paintMarks()
    return true
  },
  pageButtons(on) { pageBtns = on; decorate() },
  moveMode(on) { moveOn = on; if (!on) hideHandle() },
  setGrid(g) { grid = g },
  capture: (refs, base) => capturePages(refs, base),
  anchor: () => findAnchor(),
  info: () => lastInfo,
  restore: a => { if (a) restoreAnchor(a) },
  print() {
    // in stampa: una pagina per foglio, a grandezza reale, senza spazi tra le pagine
    printLayout()
    document.querySelectorAll('.imp-sel, .imp-hover').forEach(e => e.classList.remove('imp-sel', 'imp-hover'))
    const back = () => { window.removeEventListener('afterprint', back); layoutPages(spreadMode); decorate() }
    window.addEventListener('afterprint', back)
    setTimeout(() => window.print(), 300)
  },
}
;(window as unknown as { imp: ViewerApi }).imp = api

/** Aspetta che Vivliostyle abbia finito di riempire le pagine (il numero di pagine resta fermo). */
async function settle() {
  let n = -1
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 60))
    const m = pages().length
    if (m === n && m > 0) return
    n = m
  }
}

function findAnchor(): Anchor | null {
  const sel = selId ? document.querySelector<HTMLElement>(`[data-vivliostyle-page-container] [data-bid="${CSS.escape(selId)}"]`) : null
  if (sel) { const r = sel.getBoundingClientRect(); if (r.bottom > 0 && r.top < window.innerHeight) return { bid: selId, page: -1, y: r.top } }
  const ps = pages()
  const i = ps.findIndex(p => p.getBoundingClientRect().bottom > 0)
  return i >= 0 ? { bid: null, page: i, y: ps[i]!.getBoundingClientRect().top } : null
}
function restoreAnchor(a: Anchor) {
  const el = a.bid ? document.querySelector<HTMLElement>(`[data-vivliostyle-page-container] [data-bid="${CSS.escape(a.bid)}"]`) : pages()[Math.min(a.page, pages().length - 1)]
  if (!el) return
  window.scrollBy(0, el.getBoundingClientRect().top - a.y)
}

/* ---- passaggi di testo commentati: evidenziati con la Highlight API (non si tocca il testo della pagina) */
function textRange(root: HTMLElement, quote: string): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: { n: Text; start: number }[] = []
  let all = ''
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) { nodes.push({ n, start: all.length }); all += n.data }
  const norm = (s: string) => s.replace(/\s+/g, ' ')
  // confronto con gli spazi normalizzati: si costruisce una mappa posizione-normalizzata -> posizione reale
  const map: number[] = []
  let flat = ''
  for (let i = 0; i < all.length; i++) {
    const ch = /\s/.test(all[i]!) ? ' ' : all[i]!
    if (ch === ' ' && flat.endsWith(' ')) continue
    flat += ch; map.push(i)
  }
  const q = norm(quote).trim()
  const at = flat.indexOf(q)
  if (at < 0 || !q) return null
  const s = map[at]!, e = map[at + q.length - 1]! + 1
  const pos = (k: number) => { const x = nodes.filter(o => o.start <= k).pop()!; return { node: x.n, off: Math.min(k - x.start, x.n.data.length) } }
  const a = pos(s), b = pos(e - 1)
  const r = document.createRange()
  r.setStart(a.node, a.off); r.setEnd(b.node, b.off + 1)
  return r
}
function paintMarks() {
  markRanges = []
  const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight
  const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights
  for (const m of markList) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[data-vivliostyle-page-container] [data-bid="${CSS.escape(m.blockId)}"]`))) {
      const r = textRange(el, m.quote)
      if (r) { markRanges.push({ range: r, threadId: m.threadId }); break }
    }
  }
  if (H && reg) reg.set('imp-cm', new H(...markRanges.map(x => x.range)))
}
function markAt(x: number, y: number): string | null {
  const d = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }
  let node: Node | null = null, off = 0
  const cp = d.caretPositionFromPoint?.(x, y)
  if (cp) { node = cp.offsetNode; off = cp.offset } else { const cr = d.caretRangeFromPoint?.(x, y); if (cr) { node = cr.startContainer; off = cr.startOffset } }
  if (!node) return null
  for (const m of markRanges) { try { if (m.range.isPointInRange(node, off)) return m.threadId } catch { /* nodo di un altro documento */ } }
  return null
}

/* ---- selezione e segnaposto dei commenti dopo ogni impaginazione */
function decorate() {
  paintMarks()
  document.querySelectorAll('.imp-pin, .imp-pagebtn').forEach(e => e.remove())
  if (pageBtns) {
    const z = parseFloat(vp.style.zoom || '1') || 1
    pages().forEach((page, i) => {
      const b = document.createElement('button')
      b.className = 'imp-pagebtn'
      b.type = 'button'
      b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4"/></svg>Modifica con un prompt'
      b.setAttribute('aria-label', `Modifica la pagina ${i + 1} con un prompt`)
      b.style.zoom = String(1 / z) // resta leggibile a ogni ingrandimento dell'anteprima
      b.onclick = e => {
        e.stopPropagation()
        const ids = Array.from(new Set(Array.from(page.querySelectorAll<HTMLElement>('[data-bid]')).map(x => x.dataset.bid!))).slice(0, 60)
        const titles = Array.from(page.querySelectorAll<HTMLElement>('h1, h2, h3')).map(h => (h.textContent || '').trim()).filter(Boolean).slice(0, 4)
        api.onPagePrompt?.({ n: i + 1, tpl: lastInfo[i]?.tpl ?? '', ids, titles })
      }
      page.appendChild(b)
    })
  }
  if (selId) api.select(selId, false)
  for (const pin of pinList) {
    const el = document.querySelector<HTMLElement>(`[data-vivliostyle-page-container] [data-bid="${CSS.escape(pin.blockId)}"]`)
    const page = el?.closest<HTMLElement>('[data-vivliostyle-page-container]')
    if (!el || !page) continue
    const pr = page.getBoundingClientRect(), er = el.getBoundingClientRect()
    const scale = pr.width / page.offsetWidth || 1
    const b = document.createElement('button')
    b.className = 'imp-pin'
    b.textContent = String(pin.count)
    b.title = `${pin.count} commenti aperti`
    b.style.left = `${Math.min(er.right - pr.left, pr.width - 30) / scale + 6}px`
    b.style.top = `${(er.top - pr.top) / scale}px`
    b.onclick = e => { e.stopPropagation(); api.onPin?.(pin.threadId) }
    page.appendChild(b)
  }
}

/* ---- clic e passaggio del mouse: il blocco più interno con data-bid */
let hover: Element | null = null
document.addEventListener('mouseover', e => {
  const t = (e.target as Element).closest?.('[data-vivliostyle-page-container] [data-bid]')
  if (t === hover) return
  hover?.classList.remove('imp-hover')
  hover = t
  hover?.classList.add('imp-hover')
})
document.addEventListener('click', e => {
  const s = document.getSelection()
  if (s && !s.isCollapsed && s.toString().trim()) return // si sta selezionando una frase: niente clic sul blocco
  const th = markAt(e.clientX, e.clientY)
  if (th) { e.preventDefault(); api.onPin?.(th); return }
  const t = (e.target as Element).closest?.('[data-bid]') as HTMLElement | null
  if (t && t.closest('[data-vivliostyle-page-container]')) { e.preventDefault(); api.onPick?.(t.dataset.bid!) }
})

/* ---- frase selezionata nella pagina: la si passa all'editor per commentarla (come in Acrobat) o chiedere una modifica */
document.addEventListener('mouseup', () => setTimeout(() => {
  const s = document.getSelection()
  const q = s && !s.isCollapsed ? s.toString().replace(/\s+/g, ' ').trim() : ''
  if (!s || !q || q.length < 2) { api.onTextSel?.(null); return }
  const r = s.getRangeAt(0)
  const start = (r.startContainer.nodeType === 1 ? r.startContainer as Element : r.startContainer.parentElement)?.closest<HTMLElement>('[data-vivliostyle-page-container] [data-bid]')
  if (!start) { api.onTextSel?.(null); return }
  const rects = Array.from(r.getClientRects()).filter(x => x.width > 0)
  const top = rects[0] ?? r.getBoundingClientRect()
  api.onTextSel?.({ bid: start.dataset.bid!, quote: q.slice(0, 400), x: top.left, y: top.top, w: top.width, h: top.height })
}, 0))
document.addEventListener('mousedown', e => { if (!(e.target as Element).closest?.('.imp-pin')) api.onTextSel?.(null) })
window.addEventListener('scroll', () => { const s = document.getSelection(); if (s && !s.isCollapsed) api.onTextSel?.(null) }, { passive: true })

/* ---- brochure: ogni sezione è una pagina; avviso se il contenuto non ci sta e continua sulla pagina dopo */
function overflowWarnings(sections: SectionInfo[]): Warn[] {
  const ps = pages()
  const out: Warn[] = []
  document.querySelectorAll('.imp-over').forEach(e => e.classList.remove('imp-over'))
  for (const s of sections) {
    const i = ps.findIndex(p => p.querySelector(`.pg[data-bid="${CSS.escape(s.id)}"]`))
    const box = i >= 0 ? ps[i]!.querySelector<HTMLElement>(`.pg[data-bid="${CSS.escape(s.id)}"] .pgc`) : null
    if (!box) continue
    // il riquadro della pagina taglia ciò che non ci sta: quanto testo resta fuori, in proporzione
    // ciò che esce in basso (testo) o a destra (numeri in fila), in proporzione
    const extra = Math.max(box.scrollHeight - box.clientHeight, (box.scrollWidth - box.clientWidth) * box.clientHeight / box.clientWidth)
    if (extra > 2) { box.classList.add('imp-over'); out.push({ section: s.id, title: s.title, page: i + 1, fill: 1 + extra / box.clientHeight, tight: s.tight, kind: 'lunga' }) }
  }
  return out
}

/* ---- avvisi: sezioni che finiscono con poche righe da sole su una pagina */
function warnings(sections: SectionInfo[], contentTop: number, contentH: number): Warn[] {
  const ps = pages()
  const byPage = ps.map(p => new Set(Array.from(p.querySelectorAll<HTMLElement>('[data-bid]')).map(e => e.dataset.bid!)))
  const out: Warn[] = []
  for (const s of sections) {
    const idx = byPage.map((set, i) => (set.has(s.id) ? i : -1)).filter(i => i >= 0)
    if (idx.length < 2) continue
    const last = idx[idx.length - 1]!
    const blocks = new Set(s.blocks)
    const others = [...byPage[last]!].filter(b => b !== s.id && !blocks.has(b))
    if (others.length) continue
    const page = ps[last]!
    const pr = page.getBoundingClientRect()
    let bottom = 0
    page.querySelectorAll<HTMLElement>('[data-bid]').forEach(e => { if (blocks.has(e.dataset.bid!)) bottom = Math.max(bottom, e.getBoundingClientRect().bottom) })
    if (!bottom) continue
    const fill = ((bottom - pr.top) / pr.height - contentTop) / contentH
    if (fill < 0.3) out.push({ section: s.id, title: s.title, page: last + 1, fill: Math.max(0, Math.round(fill * 100) / 100), tight: s.tight })
  }
  return out
}

/* ---- template di ogni pagina e controllo da designer ----------------------------------------------
   Il template si riconosce da cosa c'è nella pagina (copertina, apertura, titolo di sezione e sua posizione,
   foto in fondo, box grafici, tabelle dei temi, zone GRI e allegati). I difetti sono quelli che guarda
   un graphic designer: pagina quasi vuota, titolo rimasto da solo in fondo, troppe pagine di solo testo,
   più box di evidenza nella stessa pagina. */
const CONTENT = 'p, h3, h4, table, .box, .tbox, blockquote, figure, .cardrow, .dato, .hgrid'
function pageInfo(contentTop: number, contentH: number): PageInfo[] {
  const out: PageInfo[] = []
  let textRun = 0
  pages().forEach((p, i) => {
    const q = (sel: string) => p.querySelector(sel)
    const pr = p.getBoundingClientRect()
    const rel = (y: number) => ((y - pr.top) / pr.height - contentTop) / contentH
    const secs = Array.from(new Set(Array.from(p.querySelectorAll<HTMLElement>('section.sec[data-bid]')).map(e => e.dataset.bid!)))
    const heads = Array.from(p.querySelectorAll<HTMLElement>('section.sec .sechead h3'))
    const els = Array.from(p.querySelectorAll<HTMLElement>(CONTENT)).filter(e => !e.closest('.pfl, .pfr, .chapmark, .band') && e.getBoundingClientRect().height > 0)
    const bottom = els.reduce((m, e) => Math.max(m, e.getBoundingClientRect().bottom), 0)
    const fill = bottom ? Math.max(0, Math.min(1, rel(bottom))) : 0
    let tpl = 'T09'
    if (q('.cover')) tpl = 'T01'
    else if (q('.tocpage')) tpl = 'T02'
    else if (q('.opener')) tpl = 'T03'
    else if (q('.hl-page')) tpl = 'T05'
    else if (q('.back')) tpl = 'T15'
    else if (q('section[data-zone="gri"]')) tpl = 'T13'
    else if (q('section[data-zone="allegati"]')) tpl = 'T14'
    else if (q('section.c1 p.sign')) tpl = 'T04'
    else if (q('table.temi')) tpl = 'T11'
    else if (q('.band')) tpl = 'T10'
    else if (q('.box')) tpl = 'T12'
    else if (heads.length) {
      const top = rel(heads[0]!.getBoundingClientRect().top)
      tpl = top < 0.2 ? (heads[0]!.closest('section.cw') ? 'T07' : 'T06') : 'T08'
    } else if (q('section.cw')) tpl = 'T07'
    const issues: string[] = []
    const flowing = ['T06', 'T07', 'T08', 'T09', 'T11', 'T12'].includes(tpl)
    const next = pages()[i + 1]
    const beforeOpener = !next || !!next.querySelector('.opener, .back')
    if (flowing && fill < 0.3 && !beforeOpener) issues.push('pagina quasi vuota')
    if ((flowing || tpl === 'T13' || tpl === 'T14') && fill < 0.12 && beforeOpener) issues.push('poche righe da sole prima dell\'apertura')
    // titolo o sottotitolo rimasto da solo in fondo alla pagina
    for (const h of Array.from(p.querySelectorAll<HTMLElement>('section.sec h3, section.sec h4'))) {
      const hb = h.getBoundingClientRect().bottom
      if (rel(hb) > 0.82 && !els.some(e => e !== h && !e.contains(h) && e.getBoundingClientRect().top > hb - 1)) issues.push('titolo da solo in fondo alla pagina')
    }
    if (tpl === 'T10' && fill < 0.05) issues.push('foto da sola nella pagina')
    if (p.querySelectorAll('p.evid').length > 1) issues.push('più di un box lilla nella pagina')
    // ritmo: pagine di solo testo di fila
    const breath = !!q('blockquote, .box, p.evid, .band, .kpi, table, figure')
    textRun = ['T06', 'T07', 'T08', 'T09'].includes(tpl) && !breath ? textRun + 1 : 0
    if (textRun >= 3) issues.push('tre pagine di solo testo di fila')
    out.push({ n: i + 1, tpl, fill: Math.round(fill * 100) / 100, sections: secs, issues })
  })
  return out
}

/* ---- ritocchi a mano sulla griglia: si trascina un componente (foto, citazione, box grafico, tabella)
   e lo si lascia tra due blocchi del testo. La linea di aggancio cade sempre sul bordo di un blocco,
   nella colonna sotto il puntatore: il componente entra nel flusso lì e il testo si adatta. */
const MOV = 'section.sec .flow [data-bid]'
const TGT = 'section.sec .flow [data-bid]'
let handle: HTMLButtonElement | null = null
let handleFor: HTMLElement | null = null
let line: HTMLDivElement | null = null
let drag: { bid: string; dk: string | null; el: HTMLElement; drop: { target: string; where: 'before' | 'after' } | null
  gx: number; gy: number; w: number; h: number; alt: boolean
  free: { anchor: string; dx: number; dy: number; w: number; pg: number; x: number; y: number } | null } | null = null
let ghost: HTMLDivElement | null = null
const zoomOf = () => parseFloat(vp.style.zoom || '1') || 1
function hideHandle() { handle?.remove(); handle = null; handleFor = null }
function movable(t: Element | null): HTMLElement | null {
  const dk = t?.closest?.('[data-vivliostyle-page-container] [data-dk]') as HTMLElement | null
  if (dk) return dk
  // il blocco di primo livello sotto il puntatore (testo, foto, box, tabella), mai dentro i temi materiali
  let el = t?.closest?.(MOV) as HTMLElement | null
  while (el) {
    const par = el.parentElement?.closest<HTMLElement>('[data-bid]')
    if (!par || par.tagName === 'SECTION') break
    el = par
  }
  if (!el || el.closest('.tema')) return null
  return el
}
function showHandle(el: HTMLElement) {
  if (handleFor === el) return
  hideHandle()
  const page = el.closest<HTMLElement>('[data-vivliostyle-page-container]')
  if (!page) return
  const pr = page.getBoundingClientRect(), er = el.getBoundingClientRect()
  const sc = pr.width / page.offsetWidth || 1
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'imp-move'
  b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/></svg>Sposta'
  b.setAttribute('aria-label', 'Sposta questo componente')
  b.style.zoom = String(1 / zoomOf())
  const z = zoomOf()
  b.style.left = `${((er.left - pr.left) / sc) * z}px`
  b.style.top = `${((er.top - pr.top) / sc) * z}px` // dentro l'angolo del blocco: raggiungerla non fa passare su altri blocchi
  b.addEventListener('pointerdown', e => startDrag(e, el))
  page.appendChild(b)
  handle = b; handleFor = el
}
document.addEventListener('mouseover', e => {
  if (!moveOn || drag) return
  const t = e.target as Element
  if (t.closest?.('.imp-move')) return
  const el = movable(t)
  if (el) showHandle(el)
  else if (!t.closest?.('[data-vivliostyle-page-container]')) hideHandle()
})
function startDrag(e: PointerEvent, el: HTMLElement) {
  e.preventDefault(); e.stopPropagation()
  const r = el.getBoundingClientRect()
  const dk = el.dataset.dk ?? null
  drag = { bid: el.dataset.bid ?? '', dk, el, drop: null, gx: e.clientX - r.left, gy: e.clientY - r.top, w: r.width, h: r.height, free: null, alt: !dk && e.altKey }
  if (dk) el.classList.add('imp-dragging')
  else document.querySelectorAll(`[data-bid="${CSS.escape(drag.bid)}"]`).forEach(x => x.classList.add('imp-dragging'))
  document.body.classList.add('imp-is-dragging')
  hideHandle()
  window.addEventListener('pointermove', onDrag)
  window.addEventListener('pointerup', endDrag, { once: true })
  window.addEventListener('keydown', cancelKey)
}
function cancelKey(e: KeyboardEvent) { if (e.key === 'Escape') finishDrag(false) }
function onDrag(e: PointerEvent) {
  if (!drag) return
  // scorrimento automatico vicino ai bordi
  if (e.clientY < 60) window.scrollBy(0, -18); else if (e.clientY > window.innerHeight - 60) window.scrollBy(0, 18)
  drag.alt = !drag.dk && e.altKey
  if (drag.alt) { ghost?.remove(); ghost = null; drag.free = null; drag.drop = snapAt(e.clientX, e.clientY) ?? drag.drop; return }
  line?.remove(); line = null; drag.drop = null
  drag.free = freeAt(e.clientX, e.clientY) ?? drag.free
}
/** posizione libera agganciata alla griglia: margini, colonne e mezze colonne in orizzontale, righe da 14 pt in verticale */
function freeAt(x: number, y: number): { anchor: string; dx: number; dy: number; w: number; pg: number; x: number; y: number } | null {
  const d = drag!
  const page = (document.elementFromPoint(x, y) as Element | null)?.closest<HTMLElement>('[data-vivliostyle-page-container]')
  if (!page) return null
  const pr = page.getBoundingClientRect()
  const sc = pr.width / page.offsetWidth || 1
  const toMM = (px: number) => px / sc / PXMM
  const wmm = toMM(d.w), hmm = toMM(d.h)
  let xm = toMM(x - d.gx - pr.left), ym = toMM(y - d.gy - pr.top)
  const colW = (grid.PW - grid.ML - grid.MR - grid.gut * (grid.cols - 1)) / grid.cols
  const xs: number[] = []
  for (let c = 0; c < grid.cols; c++) { const x0 = grid.ML + c * (colW + grid.gut); xs.push(x0, x0 + (colW - grid.gut) / 2 + grid.gut) }
  const rights = Array.from({ length: grid.cols }, (_, c) => grid.ML + c * (colW + grid.gut) + colW)
  // il bordo sinistro si aggancia a colonne e mezze colonne, oppure il bordo destro alla fine di una colonna
  let bx = xs[0]!, bd = Infinity
  for (const g of xs) if (Math.abs(xm - g) < bd) { bd = Math.abs(xm - g); bx = g }
  for (const g of rights) if (Math.abs(xm + wmm - g) < bd) { bd = Math.abs(xm + wmm - g); bx = g - wmm }
  xm = Math.max(grid.ML, Math.min(bx, grid.PW - grid.MR - wmm))
  const line = 14 * 25.4 / 72 // una riga di testo, in mm
  ym = grid.MT + Math.round((ym - grid.MT) / line) * line
  ym = Math.max(grid.MT, Math.min(ym, grid.PH - grid.MB - Math.min(hmm, grid.PH - grid.MT - grid.MB)))
  const pg = pages().indexOf(page)
  const showGhost = () => {
    if (!ghost) { ghost = document.createElement('div'); ghost.className = 'imp-ghost' }
    if (ghost.parentElement !== page) page.appendChild(ghost)
    const z = zoomOf()
    ghost.style.zoom = String(1 / z)
    ghost.style.left = `${xm * PXMM * z}px`; ghost.style.top = `${ym * PXMM * z}px`
    ghost.style.width = `${wmm * PXMM * z}px`; ghost.style.height = `${hmm * PXMM * z}px`
  }
  // elemento fisso (copertina, apertura, retro): resta nella sua pagina, conta solo lo spostamento
  if (d.dk) {
    if (!page.contains(d.el)) return null
    showGhost()
    return { anchor: '', dx: 0, dy: 0, w: wmm, pg, x: xm, y: ym }
  }
  // blocco di ancoraggio: l'ultimo blocco che inizia sopra il punto (o il primo della pagina)
  const blocks = Array.from(page.querySelectorAll<HTMLElement>(TGT)).filter(c => {
    if (c.closest('.imp-dragging, .free-el') || c.classList.contains('imp-dragging')) return false
    const par = c.parentElement?.closest('[data-bid]')
    return (!par || par.tagName === 'SECTION') && c.getBoundingClientRect().height > 0
  })
  if (!blocks.length) return null
  const yOf = (c: HTMLElement) => toMM(c.getBoundingClientRect().top - pr.top) - (parseFloat(getComputedStyle(c).marginTop) || 0) / PXMM
  const above = blocks.filter(c => yOf(c) <= ym + 0.5).sort((a, b) => yOf(b) - yOf(a))
  const a = above[0] ?? blocks.sort((p, q) => yOf(p) - yOf(q))[0]!
  const ax = toMM(a.getBoundingClientRect().left - pr.left), ay = yOf(a)
  showGhost()
  const r2 = (n: number) => Math.round(n * 100) / 100
  return { anchor: a.dataset.bid!, dx: r2(xm - ax), dy: r2(ym - ay), w: r2(wmm), pg, x: r2(xm), y: r2(ym) }
}
/** punto di aggancio sotto il puntatore: il bordo (sopra o sotto) del blocco più vicino nella colonna; mostra la linea */
function snapAt(x: number, y: number): { target: string; where: 'before' | 'after' } | null {
  const page = (document.elementFromPoint(x, y) as Element | null)?.closest<HTMLElement>('[data-vivliostyle-page-container]')
  if (!page) return null
  const cands = Array.from(page.querySelectorAll<HTMLElement>(TGT)).filter(c => {
    if (c.closest('.imp-dragging') || c.classList.contains('imp-dragging')) return false
    const par = c.parentElement?.closest('[data-bid]')
    return !par || par.tagName === 'SECTION' // solo blocchi di primo livello
  })
  let best: { el: HTMLElement; where: 'before' | 'after'; d: number; y: number } | null = null
  for (const c of cands) {
    const r = c.getBoundingClientRect()
    if (!r.height) continue
    const inCol = x >= r.left - 8 && x <= r.right + 8
    for (const [where, yy] of [['before', r.top], ['after', r.bottom]] as const) {
      const d = Math.abs(y - yy) + (inCol ? 0 : 400)
      if (!best || d < best.d) best = { el: c, where, d, y: yy }
    }
  }
  if (!best) return null
  const pr = page.getBoundingClientRect(), r = best.el.getBoundingClientRect()
  const sc = pr.width / page.offsetWidth || 1
  if (!line) { line = document.createElement('div'); line.className = 'imp-dropline' }
  if (line.parentElement !== page) page.appendChild(line)
  const z = zoomOf()
  line.style.left = `${((r.left - pr.left) / sc) * z}px`
  line.style.width = `${(r.width / sc) * z}px`
  line.style.top = `${((best.y - pr.top) / sc) * z - 2}px`
  line.style.zoom = String(1 / z)
  return { target: best.el.dataset.bid!, where: best.where }
}
function endDrag() { finishDrag(true) }
function finishDrag(apply: boolean) {
  window.removeEventListener('pointermove', onDrag)
  window.removeEventListener('keydown', cancelKey)
  document.querySelectorAll('.imp-dragging').forEach(x => x.classList.remove('imp-dragging'))
  document.body.classList.remove('imp-is-dragging')
  line?.remove(); line = null
  ghost?.remove(); ghost = null
  const d = drag; drag = null
  if (!apply || !d) return
  if (d.dk && d.free) {
    // spostamento dell'elemento fisso: differenza tra il punto agganciato e dove sta adesso
    const page = d.el.closest<HTMLElement>('[data-vivliostyle-page-container]')!
    const pr = page.getBoundingClientRect(), er = d.el.getBoundingClientRect()
    const sc = pr.width / page.offsetWidth || 1
    const cx = (er.left - pr.left) / sc / PXMM, cy = (er.top - pr.top) / sc / PXMM
    api.onPlaceDecor?.(d.dk, Math.round((d.free.x - cx) * 100) / 100, Math.round((d.free.y - cy) * 100) / 100)
  } else if (d.alt && d.drop && d.drop.target !== d.bid) api.onMoveBlock?.(d.bid, d.drop.target, d.drop.where)
  else if (!d.alt && d.free && d.free.anchor !== d.bid) api.onPlaceBlock?.(d.bid, d.free)
}

/* ---- come in Canva: maniglia per la larghezza sull'elemento selezionato, testo scritto sulla pagina, Canc per eliminare */
let knob: HTMLDivElement | null = null
function showKnob() {
  knob?.remove(); knob = null
  if (!moveOn || !selId) return
  const el = movable(document.querySelector(`[data-vivliostyle-page-container] [data-bid="${CSS.escape(selId)}"]`))
  if (!el || el.dataset.bid !== selId) return
  const page = el.closest<HTMLElement>('[data-vivliostyle-page-container]')!
  const pr = page.getBoundingClientRect(), er = el.getBoundingClientRect()
  const sc = pr.width / page.offsetWidth || 1, z = zoomOf()
  const k = document.createElement('div')
  k.className = 'imp-knob'; k.title = 'Trascina per cambiare la larghezza'
  k.style.zoom = String(1 / z)
  k.style.left = `${((er.right - pr.left) / sc) * z - 7}px`
  k.style.top = `${((er.bottom - pr.top) / sc) * z - 7}px`
  k.addEventListener('pointerdown', ev => {
    ev.preventDefault(); ev.stopPropagation()
    const x0 = ev.clientX, w0 = er.width / sc / PXMM
    const colW = (grid.PW - grid.ML - grid.MR - grid.gut * (grid.cols - 1)) / grid.cols
    const steps = [ (colW - grid.gut) / 2, colW, colW * 1.5 + grid.gut / 2, grid.PW - grid.ML - grid.MR ]
    let w = w0
    const mv = (m: PointerEvent) => {
      const raw = w0 + (m.clientX - x0) / sc / PXMM
      w = steps.reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a))
      el.style.outline = '2px dashed #4400B3'
      el.style.width = `${w * PXMM}px`
    }
    const up = () => {
      window.removeEventListener('pointermove', mv)
      el.style.outline = ''
      if (Math.abs(w - w0) > 0.5) api.onResizeBlock?.(selId!, Math.round(w * 100) / 100, !!el.closest('.free-el'))
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up, { once: true })
  })
  page.appendChild(k)
  knob = k
}
const TEXTEL = 'P, H4, BLOCKQUOTE'
document.addEventListener('dblclick', e => {
  if (!moveOn) return
  const ek = (e.target as Element).closest?.('[data-vivliostyle-page-container] [data-ek]') as HTMLElement | null
  const t = ek ?? (e.target as Element).closest?.('[data-vivliostyle-page-container] [data-bid]') as HTMLElement | null
  if (!t || (!ek && !t.matches(TEXTEL))) return
  if (!ek && document.querySelectorAll(`[data-vivliostyle-page-container] [data-bid="${CSS.escape(t.dataset.bid!)}"]`).length > 1) return // spezzato tra due pagine: si modifica nel pannello
  e.preventDefault()
  hideHandle()
  t.contentEditable = 'true'
  t.classList.add('imp-editing')
  t.focus()
  const done = (save: boolean) => {
    t.removeEventListener('blur', onBlur); t.removeEventListener('keydown', onKey)
    t.contentEditable = 'false'; t.classList.remove('imp-editing')
    if (save) api.onInlineEdit?.(t.dataset.ek ? `ek:${t.dataset.ek}` : t.dataset.bid!, t.innerHTML)
  }
  const onBlur = () => done(true)
  const onKey = (k: KeyboardEvent) => {
    if (k.key === 'Escape') { k.preventDefault(); t.blur() }
    if (k.key === 'Enter' && (k.metaKey || k.ctrlKey)) { k.preventDefault(); t.blur() }
    if (k.key === 'b' && (k.metaKey || k.ctrlKey)) { k.preventDefault(); document.execCommand('bold') }
  }
  t.addEventListener('blur', onBlur); t.addEventListener('keydown', onKey)
})
document.addEventListener('keydown', e => {
  if (!moveOn || !selId) return
  if (e.key !== 'Delete' && e.key !== 'Backspace') return
  if ((e.target as HTMLElement).isContentEditable || document.querySelector('.imp-editing')) return
  const el = document.querySelector(`[data-vivliostyle-page-container] section.sec [data-bid="${CSS.escape(selId)}"]`)
  if (!el || el.tagName === 'SECTION') return
  e.preventDefault()
  api.onDeleteBlock?.(selId)
})

/* ---- foto trascinate dal computer sulla pagina */
const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')
let fileDrop: { target: string; where: 'before' | 'after' } | null = null
document.addEventListener('dragover', e => {
  if (!moveOn || !hasFiles(e)) return
  e.preventDefault()
  e.dataTransfer!.dropEffect = 'copy'
  if (e.clientY < 60) window.scrollBy(0, -18); else if (e.clientY > window.innerHeight - 60) window.scrollBy(0, 18)
  fileDrop = snapAt(e.clientX, e.clientY)
})
document.addEventListener('dragleave', e => { if (!e.relatedTarget) { line?.remove(); line = null; fileDrop = null } })
document.addEventListener('drop', e => {
  if (!moveOn || !hasFiles(e)) return
  e.preventDefault()
  const files = Array.from(e.dataTransfer!.files).filter(f => f.type.startsWith('image/'))
  const at = snapAt(e.clientX, e.clientY) ?? fileDrop
  line?.remove(); line = null; fileDrop = null
  if (files.length && at) api.onDropFiles?.(files, at.target, at.where)
})

/* ---- elementi liberi: dopo l'impaginazione si misura dove sono finiti e si corregge verso il punto voluto */
function freeFixes(): FreeFix[] {
  const out: FreeFix[] = []
  const ps = pages()
  document.querySelectorAll<HTMLElement>('.free-el[data-target]').forEach(el => {
    const [pg, x, y] = (el.dataset.target || '').split(',').map(Number)
    const page = el.closest<HTMLElement>('[data-vivliostyle-page-container]')
    if (!page || ps.indexOf(page) !== pg) return // finito su un'altra pagina: resta legato al suo blocco
    const pr = page.getBoundingClientRect(), er = el.getBoundingClientRect()
    const sc = pr.width / page.offsetWidth || 1
    const ax = (er.left - pr.left) / sc / PXMM, ay = (er.top - pr.top) / sc / PXMM
    out.push({ bid: el.dataset.free!, ddx: Math.round((x! - ax) * 100) / 100, ddy: Math.round((y! - ay) * 100) / 100 })
  })
  return out
}

/* ---- modalità tavola: cattura delle pagine in elementi separati ---------------------------------- */
const KEEP = ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'word-spacing', 'text-transform', 'text-align',
  'text-indent', 'color', 'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'border-top', 'border-right', 'border-bottom', 'border-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'display', 'list-style-type', 'white-space', 'vertical-align',
  'grid-template-columns', 'column-gap', 'row-gap', 'flex-direction', 'flex-wrap', 'align-items', 'justify-content', 'flex-grow', 'flex-shrink', 'flex-basis',
  'width', 'height', 'min-height', 'box-sizing', 'hyphens', 'opacity', 'position', 'left', 'top', 'right', 'bottom', 'border-collapse', 'table-layout', 'object-fit', 'overflow-wrap', 'text-wrap', 'column-count', 'column-fill', 'text-decoration-line', 'text-decoration-color', 'text-align-last', 'font-variant-numeric', 'font-feature-settings']
const UNIT = 'h1, h2, h3, h4, p, blockquote, figcaption, table, ul, ol, .box, .tbox, .tema, .chip, .hk, .cardrow, .dato, .trow, .vrow, .frow, .labs, .bar'
const TEXTTAG = /^(P|H1|H2|H3|H4|BLOCKQUOTE|LI)$/
function inlineClone(el: Element, root: boolean, rewrite: (u: string) => string): Element {
  const c = el.cloneNode(false) as Element
  if (c instanceof HTMLElement || c instanceof SVGElement) {
    const cs = getComputedStyle(el)
    const st: string[] = []
    for (const k of KEEP) {
      let v = cs.getPropertyValue(k)
      if (!v || v === 'normal' && k !== 'white-space') continue
      if (k === 'background-image' && v !== 'none') v = v.replace(/url\("?([^")]+)"?\)/g, (_m, u: string) => `url("${rewrite(u)}")`)
      st.push(`${k}:${v}`)
    }
    if (root) st.push('margin:0', 'position:relative', 'left:auto', 'top:auto', 'right:auto', 'bottom:auto', 'width:100%', 'height:auto', 'transform:none')
    c.setAttribute('style', st.join(';'))
    for (const a of ['data-bid', 'data-dk', 'data-ek', 'id', 'class', 'contenteditable', 'data-free', 'data-target', 'data-one', 'data-wide']) c.removeAttribute(a)
    if (c instanceof HTMLImageElement) c.setAttribute('src', rewrite((el as HTMLImageElement).src))
  }
  // ::before / ::after (es. il quadratino degli elenchi): diventano uno span con gli stessi stili
  if (c instanceof HTMLElement) for (const ps of ['::before', '::after'] as const) {
    const pc = getComputedStyle(el, ps), ct = pc.content
    if (!ct || ct === 'none' || ct === 'normal') continue
    const txt = /^".*"$/.test(ct) ? ct.slice(1, -1) : ''
    if (!txt && !/^""$/.test(ct)) continue // contatori e simili: si lasciano perdere
    const sp = document.createElement('span')
    const st: string[] = []
    for (const k of ['position', 'left', 'top', 'right', 'bottom', 'width', 'height', 'display', 'background-color', 'color', 'font-family', 'font-size', 'font-weight', 'line-height', 'margin-left', 'margin-right', 'vertical-align', 'border-top', 'border-right', 'border-bottom', 'border-left']) {
      const v = pc.getPropertyValue(k); if (v && v !== 'auto' && v !== 'normal') st.push(`${k}:${v}`)
    }
    sp.setAttribute('style', st.join(';'))
    sp.setAttribute('contenteditable', 'false')
    if (txt) sp.textContent = txt
    if (ps === '::before') c.prepend(sp); else c.append(sp)
  }
  for (const ch of Array.from(el.childNodes)) {
    if (ch.nodeType === 3) c.appendChild(ch.cloneNode())
    else if (ch.nodeType === 1 && !(ch as Element).classList.contains('imp-pin') && !(ch as Element).classList.contains('imp-move') && !(ch as Element).classList.contains('imp-pagebtn') && !(ch as Element).classList.contains('imp-knob')) c.appendChild(inlineClone(ch as Element, false, rewrite))
  }
  return c
}
/** fondo e bordi di un elemento, come forma separata (null se non ne ha) */
function shapeOf(cs: CSSStyleDeclaration, hasFill: boolean): { fill: string; border: string } | null {
  const sides = ['top', 'right', 'bottom', 'left'].map(sd => {
    const w = parseFloat(cs.getPropertyValue(`border-${sd}-width`)) || 0
    const st = cs.getPropertyValue(`border-${sd}-style`), col = cs.getPropertyValue(`border-${sd}-color`)
    return w > 0 && st !== 'none' && !/rgba\(0, 0, 0, 0\)|transparent/.test(col) ? `border-${sd}:${w}px ${st} ${col}` : ''
  }).filter(Boolean)
  if (!hasFill && !sides.length) return null
  return { fill: hasFill ? cs.backgroundColor : 'transparent', border: sides.join(';') }
}
/** il testo senza fondo e senza bordi (restano gli spessori, così il testo non si sposta): li disegna la forma sotto */
function bare(c: HTMLElement) { c.style.backgroundColor = 'transparent'; c.style.borderColor = 'transparent' }
/** Un blocco spezzato tra due colonne (colonne CSS) ha un solo riquadro largo quanto entrambe: lo si divide nei suoi
    frammenti, uno per colonna, cercando il primo carattere che cade nella colonna successiva. */
const SKIPCLS = '.imp-pin, .imp-move, .imp-pagebtn, .imp-knob'
function textNodes(root: Node, skip: boolean): Text[] {
  const out: Text[] = []
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) if (!skip || !n.parentElement?.closest(SKIPCLS)) out.push(n)
  return out
}
function splitColumns(el: Element, rewrite: (u: string) => string, strip = false): { rect: DOMRect; html: string }[] | null {
  const rects = Array.from(el.getClientRects()).filter(r => r.width > 1 && r.height > 1)
  if (rects.length < 2) return null
  // i frammenti devono stare uno accanto all'altro (colonne), non uno sotto l'altro
  if (!rects.slice(1).some((r, i) => r.left > rects[i]!.right - 1)) return null
  const tn = textNodes(el, true)
  const pos: { n: Text; o: number }[] = []
  for (const n of tn) for (let o = 0; o < n.data.length; o++) pos.push({ n, o })
  if (!pos.length) return null
  const rg = document.createRange()
  const frag = (i: number) => {
    // frammento del carattere i: la colonna che contiene il suo centro (-1 se il carattere non ha forma, es. spazio a capo)
    rg.setStart(pos[i]!.n, pos[i]!.o); rg.setEnd(pos[i]!.n, pos[i]!.o + 1)
    const r = Array.from(rg.getClientRects()).find(x => x.width > 0)
    if (!r) return -1
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2
    let best = 0, bd = Infinity
    rects.forEach((f, k) => { const d = Math.max(f.left - cx, 0, cx - f.right) + Math.max(f.top - cy, 0, cy - f.bottom); if (d < bd) { bd = d; best = k } })
    return best
  }
  const fragAt = (i: number) => { for (let j = i; j < pos.length; j++) { const f = frag(j); if (f >= 0) return f } return rects.length - 1 }
  // inizio di ogni frammento: ricerca binaria (i frammenti seguono l'ordine del testo)
  const starts = [0]
  for (let k = 1; k < rects.length; k++) {
    let lo = starts[k - 1]!, hi = pos.length
    while (lo < hi) { const m = (lo + hi) >> 1; if (fragAt(m) >= k) hi = m; else lo = m + 1 }
    starts.push(lo)
  }
  const base = inlineClone(el, true, rewrite) as HTMLElement
  if (strip) bare(base)
  const out: { rect: DOMRect; html: string }[] = []
  for (let k = 0; k < rects.length; k++) {
    const a = starts[k]!, b = k + 1 < rects.length ? starts[k + 1]! : pos.length
    if (b <= a) continue
    const c = base.cloneNode(true) as HTMLElement
    const ct = textNodes(c, false)
    if (ct.length !== tn.length) return null
    const map = (i: number) => { const p = pos[i]!; return { n: ct[tn.indexOf(p.n)]!, o: p.o } }
    // si toglie il testo dopo il frammento, poi quello prima
    if (b < pos.length) { const r = document.createRange(); const e = map(b); r.setStart(e.n, e.o); r.setEnd(c, c.childNodes.length); r.deleteContents() }
    if (a > 0) { const r = document.createRange(); const s = map(a); r.setStart(c, 0); r.setEnd(s.n, s.o); r.deleteContents() }
    if (k > 0) c.style.textIndent = '0'
    if (k + 1 < rects.length && /justify/.test(c.style.textAlign)) c.style.textAlignLast = 'justify'
    out.push({ rect: rects[k]!, html: c.outerHTML })
  }
  return out.length > 1 ? out : null
}
function capturePages(refs: Record<string, ImageRefLite>, base: string): CapPage[] {
  const out: CapPage[] = []
  const rel = (u: string) => (u.startsWith(base) ? u.slice(base.length) : u)
  for (const [pi, page] of pages().entries()) {
    const pr = page.getBoundingClientRect()
    const sc = pr.width / page.offsetWidth || 1
    const mm = (px: number) => Math.round(px / sc / PXMM * 100) / 100
    const W = page.offsetWidth / PXMM, H = page.offsetHeight / PXMM
    const els: CapEl[] = []
    let bg = '#FFFFFF'
    const box = (el: Element) => { const r = el.getBoundingClientRect(); return { x: mm(r.left - pr.left), y: mm(r.top - pr.top), w: mm(r.width), h: mm(r.height) } }
    const big = (el: Element) => { const r = el.getBoundingClientRect(); return r.width / sc >= page.offsetWidth * 0.9 && r.height / sc >= page.offsetHeight * 0.9 }
    const imgFromBg = (el: Element) => {
      const cs = getComputedStyle(el)
      const bi = cs.backgroundImage
      if (!bi || bi === 'none') return false
      const urls = Array.from(bi.matchAll(/url\("?([^")]+)"?\)/g)).map(m => m[1]!)
      const b = box(el)
      for (const u of urls) {
        const ref = refs[u]
        els.push(ref ? { kind: 'img', ...b, ref } : { kind: 'img', ...b, src: rel(u) })
      }
      const grad = bi.replace(/,?\s*url\([^)]*\)/g, '').replace(/^\s*,/, '').trim()
      if (grad && grad !== 'none' && /gradient/.test(grad)) els.push({ kind: 'rect', ...b, fill: grad.replace(/"/g, "'") })
      return true
    }
    const walk = (el: Element) => {
      if (!(el instanceof HTMLElement) && !(el instanceof SVGElement)) return
      if ((el as HTMLElement).classList?.contains('imp-pin') || (el as HTMLElement).classList?.contains('imp-pagebtn') || (el as HTMLElement).classList?.contains('imp-move') || (el as HTMLElement).classList?.contains('imp-knob')) return
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return
      const r = el.getBoundingClientRect()
      if (r.width < 0.5 || r.height < 0.5) { for (const k of Array.from(el.children)) walk(k); return }
      const ownText = Array.from(el.childNodes).some(n => n.nodeType === 3 && (n.textContent || '').trim())
      const hasBgImg = cs.backgroundImage && cs.backgroundImage !== 'none'
      const bgCol = cs.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor)
      if (big(el) && (bgCol || hasBgImg) && !ownText) {
        if (bgCol) bg = cs.backgroundColor
        if (hasBgImg) imgFromBg(el)
        for (const k of Array.from(el.children)) walk(k)
        return
      }
      if (el.tagName === 'IMG') { const u = (el as HTMLImageElement).src; const ref = refs[u]; els.push(ref ? { kind: 'img', ...box(el), ref } : { kind: 'img', ...box(el), src: rel(u) }); return }
      if (hasBgImg && !ownText && !el.children.length) { imgFromBg(el); return }
      // Testi, forme e foto sempre separati: il fondo o il bordo di un box diventa una forma a sé,
      // il testo sopra resta un elemento di testo, ogni contenuto di un box composto va per conto suo.
      const shape = shapeOf(cs, !!bgCol)
      const hasText = !!(el.textContent || '').trim()
      const whole = TEXTTAG.test(el.tagName) || /^(TABLE|UL|OL)$/.test(el.tagName) || ownText || !el.children.length
      if (!whole) {
        if (shape) els.push({ kind: 'rect', ...box(el), fill: shape.fill, border: shape.border })
        if (hasBgImg) imgFromBg(el)
        for (const k of Array.from(el.children)) walk(k)
        return
      }
      if (!hasText) {
        if (shape) els.push({ kind: 'rect', ...box(el), fill: shape.fill, border: shape.border })
        if (hasBgImg) imgFromBg(el)
        return
      }
      if (el.matches(UNIT) || ownText || shape || hasBgImg) {
        const kind = TEXTTAG.test(el.tagName) || ownText ? 'text' : 'html'
        if (hasBgImg) imgFromBg(el)
        // paragrafo che continua nella colonna accanto: un elemento per colonna (come le cornici concatenate)
        const parts = splitColumns(el, u => rel(u), !!shape)
        if (parts) {
          for (const pt of parts) {
            const r = pt.rect, b = { x: mm(r.left - pr.left), y: mm(r.top - pr.top), w: mm(r.width), h: mm(r.height) }
            if (shape) els.push({ kind: 'rect', ...b, fill: shape.fill, border: shape.border })
            els.push({ kind, ...b, html: pt.html })
          }
          return
        }
        if (shape) els.push({ kind: 'rect', ...box(el), fill: shape.fill, border: shape.border })
        const c = inlineClone(el, true, u => rel(u)) as HTMLElement
        if (shape) bare(c)
        els.push({ kind, ...box(el), html: c.outerHTML })
        return
      }
      for (const k of Array.from(el.children)) walk(k)
    }
    for (const k of Array.from(page.children)) walk(k)
    widenSingle(els, W, grid.ML, grid.MR)
    out.push({ w: Math.round(W * 100) / 100, h: Math.round(H * 100) / 100, bg, els, tpl: lastInfo[pi]?.tpl, sec: lastInfo[pi]?.sections })
  }
  return out
}
