/* Il «designer»: dopo che il regista ha scelto i template, impagina davvero, guarda le pagine come farebbe un
   graphic designer e corregge da solo quello che non va. Poi riguarda il risultato.
   - sezioni che lasciano poche righe da sole su una pagina → si compattano (spazi e interlinea, mai il corpo);
   - tre pagine di solo testo di fila → un passaggio chiave va nel box lilla di evidenza;
   - quello che non riesce a correggere lo segnala, pagina per pagina.
   Tutte le scelte restano dentro i template del catalogo T01–T15 e le regole del design system. */
import type { Doc, Section } from '../types'
import type { PageInfo, RenderOut } from '../editor/LivePreview'
import { lookOf, pickEvid } from './regista'

export interface DesignResult { doc: Doc; out: RenderOut; log: string[]; changed: boolean }

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
const special = (title: string) => /\bGRI\b|indice dei contenuti|allegat|appendic/i.test(title)

function sectionsById(doc: Doc) {
  const m = new Map<string, { s: Section; chTitle: string }>()
  for (const ch of doc.chapters) for (const s of ch.sections) m.set(s.id, { s, chTitle: ch.title })
  return m
}

export async function design(doc: Doc, render: (d: Doc) => Promise<RenderOut>, onStep?: (msg: string) => void): Promise<DesignResult> {
  const work = clone(doc)
  const log: string[] = []
  if (work.meta.kind === 'brochure') { const out = await render(work); return { doc: work, out, log, changed: false } }
  onStep?.('Impagino il documento…')
  let out = await render(work)
  let compacted = 0, boxes = 0, moved = 0, removed = 0
  for (let round = 0; round < 8; round++) {
    let touched = false
    // 1. poche righe da sole su una pagina: si compatta la sezione
    const fix = out.warnings.filter(w => w.tight < 3)
    if (fix.length) {
      onStep?.('Compatto le sezioni che lasciano pagine quasi vuote…')
      const by = sectionsById(work)
      for (const w of fix) { const x = by.get(w.section); if (x) { x.s.layout.tight = w.tight + 1; compacted++; touched = true } }
    }
    // 2. ritmo: dopo tre pagine di solo testo serve un elemento che respira
    const runs = out.info.filter(p => p.issues.includes('tre pagine di solo testo di fila'))
    if (runs.length) {
      onStep?.('Rompo le pagine di solo testo…')
      const by = sectionsById(work)
      for (const p of runs) {
        const cand = [...p.sections, ...(out.info[p.n - 2]?.sections ?? [])]
          .map(id => by.get(id)).filter((x): x is { s: Section; chTitle: string } => !!x)
          .filter(x => !special(x.chTitle) && !(x.s.layout.evid?.length) && ['colonne', 'largo'].includes(lookOf(x.s)))
        for (const x of cand) {
          const ids = pickEvid(x.s)
          if (ids.length) { x.s.layout.evid = ids; boxes++; touched = true; break }
        }
      }
    }
    // 3. pagina quasi vuota prima di una sezione con la foto in fondo (che riparte sempre su pagina nuova):
    //    la foto passa alla sezione dopo dello stesso capitolo, così la sezione sale nella pagina (T08)
    // la foto che resta da sola in una pagina, o una pagina piena per meno di metà prima di una sezione con foto
    const by3 = sectionsById(work)
    const moveBand = (sid: string | undefined) => {
      const x = sid ? by3.get(sid) : undefined
      if (!x?.s.layout.band || x.s.layout.auto === false) return false // foto messa o lasciata a mano: resta
      const ch = work.chapters.find(c => c.sections.includes(x.s))!
      const i = ch.sections.indexOf(x.s)
      const to = ch.sections.slice(i + 1).find(t => !t.layout.band && lookOf(t) === 'colonne' && !t.blocks.some(b => b.type === 'sign'))
      if (to) { to.layout.band = x.s.layout.band; to.layout.bandSlot = true; moved++ } else removed++
      x.s.layout.band = null; x.s.layout.bandSlot = false
      touched = true
      return true
    }
    for (const p of out.info) {
      if (p.issues.includes('foto da sola nella pagina')) { for (const sid of p.sections) if (moveBand(sid)) break; continue }
      const nxt = out.info[p.n]
      const flowing = ['T06', 'T07', 'T08', 'T09', 'T11', 'T12'].includes(p.tpl)
      if (flowing && p.fill < 0.5 && nxt?.tpl === 'T10' && !p.sections.includes(nxt.sections[0] ?? '')) moveBand(nxt.sections[0])
      // poche righe scivolate prima dell'apertura per colpa della foto della pagina prima: la foto si toglie o si sposta
      const prev = out.info[p.n - 2]
      if (p.issues.includes('poche righe da sole prima dell\'apertura') && prev?.tpl === 'T10') for (const sid of prev.sections) if (moveBand(sid)) break
    }
    if (!touched) break
    onStep?.('Riguardo le pagine…')
    out = await render(work)
  }
  if (compacted) log.push(`Ho compattato ${compacted === 1 ? 'una sezione che lasciava' : `${compacted} sezioni che lasciavano`} poche righe da sole su una pagina.`)
  if (boxes) log.push(`Ho messo ${boxes === 1 ? 'un passaggio chiave' : `${boxes} passaggi chiave`} nel box lilla dove c'erano tre pagine di solo testo di fila.`)
  if (moved) log.push(`Ho spostato ${moved === 1 ? 'una foto di fine sezione' : `${moved} foto di fine sezione`} alla sezione successiva: lasciavano una pagina quasi vuota.`)
  if (removed) log.push(`Ho tolto ${removed === 1 ? 'una foto di fine sezione' : `${removed} foto di fine sezione`} che non trovava un posto buono: la trovi tra le foto del documento.`)
  return { doc: work, out, log, changed: compacted + boxes + moved + removed > 0 }
}

/** Riepilogo per l'interfaccia: quante pagine per template e i difetti rimasti. */
export function summary(info: PageInfo[]) {
  const byTpl: Record<string, number[]> = {}
  for (const p of info) (byTpl[p.tpl] ??= []).push(p.n)
  const issues = info.flatMap(p => p.issues.map(t => ({ page: p.n, text: t })))
  return { byTpl, issues }
}
