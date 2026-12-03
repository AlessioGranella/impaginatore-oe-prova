import { useState } from 'react'
import { assetUrl } from '../api'
import { FORMAT_DIMS, type Block, type Doc, type Layout, type PageType, type TableBlock, type TextType } from '../types'
import { Icon, Menu, Segment } from '../ui/ui'
import { AssetGridPicker, ImageField } from './ImagePicker'
import RichText from './RichText'
import TableEditor from './TableEditor'
import { TEXT_TYPES, blockLabel, clone, locate, move, newBlock, newChapter, newSection, type Sel } from './store'
import { nid } from '../api'
import { compose, lookOf, setLook } from '../local/regista'
import { MOVABLE } from '../local/engine'
import type { Look } from '../types'

interface P {
  doc: Doc; sel: Sel; setSel: (s: Sel) => void; update: (fn: (d: Doc) => void, coalesce?: string) => void
  canEdit: boolean; docId: string; onComment: (blockId: string) => void; focusNew: string | null; setFocusNew: (id: string | null) => void
}

export default function Inspector(p: P) {
  const { doc, sel } = p
  if (!sel) return <Empty />
  if (sel.kind === 'cover') return <CoverPanel {...p} />
  const w = locate(doc, sel.id)
  if (!w) return <Empty />
  if (sel.kind === 'chapter') return <ChapterPanel {...p} ci={w.ci} />
  if (sel.kind === 'section' && w.sec) return <SectionPanel {...p} ci={w.ci} si={w.si!} />
  if (sel.kind === 'block' && w.block) return <BlockPanel {...p} ci={w.ci} si={w.si!} bi={w.bi!} />
  return <Empty />
}

function Empty() {
  return (
    <div className="insp__head">
      <h2>Modifica</h2>
      <p className="hint">Clicca un testo, una foto o un box nell'anteprima, oppure una voce della struttura a sinistra. Qui compaiono i suoi campi.</p>
      <p className="hint">Le modifiche restano in bozza finché non premi «Salva versione»: ogni salvataggio crea una versione che puoi rivedere o ripristinare.</p>
    </div>
  )
}

const dims = (doc: Doc) => FORMAT_DIMS[doc.meta.format] ?? FORMAT_DIMS.a4v

/* ---------------------------------------------------------------- copertina */
function CoverPanel({ doc, update, canEdit, docId }: P) {
  const D = dims(doc)
  return (
    <>
      <div className="insp__head"><span className="insp__crumb">Documento</span><h2>Copertina e sommario</h2></div>
      <label className="oe-field"><span className="oe-label">Titolo</span>
        <input className="oe-input" disabled={!canEdit} value={doc.cover.title} onChange={e => update(d => { d.cover.title = e.target.value; d.meta.title = e.target.value }, 'cover-title')} /></label>
      <label className="oe-field"><span className="oe-label">{doc.meta.kind === 'brochure' ? 'Etichetta sopra il titolo (chip, facoltativa)' : 'Sottotitolo (in Lime, maiuscolo)'}</span>
        <input className="oe-input" disabled={!canEdit} value={doc.cover.subtitle} onChange={e => update(d => { d.cover.subtitle = e.target.value }, 'cover-sub')} /></label>
      <ImageField label="Foto di copertina" docId={docId} canEdit={canEdit} use="copertina" aspect={(D.PW + 6) / (D.PH + 6)}
        value={doc.cover.image} onChange={v => update(d => { d.cover.image = v })} />
      <div className="insp__group">
        <h3>{doc.meta.kind === 'brochure' ? 'Indice' : 'Sommario'}</h3>
        <label className="oe-check"><input type="checkbox" disabled={!canEdit} checked={doc.toc.show} onChange={e => update(d => { d.toc.show = e.target.checked })} /> Mostra la pagina {doc.meta.kind === 'brochure' ? 'dell\'indice' : 'del sommario'}</label>
        {doc.toc.show && <label className="oe-field"><span className="oe-label">Titolo della pagina</span>
          <input className="oe-input" disabled={!canEdit} value={doc.toc.title} onChange={e => update(d => { d.toc.title = e.target.value }, 'toc')} /></label>}
      </div>
      <div className="insp__group">
        <h3>Quarta di copertina</h3>
        <label className="oe-check"><input type="checkbox" disabled={!canEdit} checked={doc.back.show} onChange={e => update(d => { d.back.show = e.target.checked })} /> {doc.meta.kind === 'brochure' ? 'Pagina finale con logo, sedi e contatti' : 'Pagina finale viola con il logo'}</label>
        {doc.meta.kind === 'brochure' && doc.back.show && <ImageField label="Foto della pagina finale (facoltativa)" optional docId={docId} canEdit={canEdit} use="chiusura" aspect={(D.PW + 6) / (D.PH + 6)}
          value={doc.back.image ?? null} onChange={v => update(d => { d.back.image = v })} />}
      </div>
    </>
  )
}

/* ---------------------------------------------------------------- capitolo */
function ChapterPanel({ doc, update, canEdit, docId, setSel, ci }: P & { ci: number }) {
  const ch = doc.chapters[ci]!
  const D = dims(doc)
  return (
    <>
      <div className="insp__head"><span className="insp__crumb">Capitolo {String(ci + 1).padStart(2, '0')}</span><h2>{ch.title || 'Capitolo'}</h2></div>
      <label className="oe-field"><span className="oe-label">Titolo del capitolo</span>
        <input className="oe-input" disabled={!canEdit} value={ch.title} onChange={e => update(d => { d.chapters[ci]!.title = e.target.value }, `ch-${ch.id}`)} /></label>
      <ImageField label="Foto della pagina di apertura" docId={docId} canEdit={canEdit} use="apertura" aspect={(D.PW + 6) / (D.PH + 6)}
        value={ch.image} onChange={v => update(d => { d.chapters[ci]!.image = v })} />
      <p className="hint">Regola del report: gli animali dell'archivio vanno solo nelle aperture dei capitoli; nelle sezioni si usano le foto d'ambiente (Scenari).</p>
      {canEdit && (
        <div className="insp__group">
          <h3>Capitolo</h3>
          <div className="insp__actions">
            <button className="oe-btn oe-btn--secondary oe-btn--sm" onClick={() => { const s = newSection(); update(d => { d.chapters[ci]!.sections.push(s) }); setSel({ kind: 'section', id: s.id }) }}><Icon name="plus" />Sezione</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={ci === 0} onClick={() => update(d => move(d.chapters, ci, -1))}><Icon name="up" />Su</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={ci === doc.chapters.length - 1} onClick={() => update(d => move(d.chapters, ci, 1))}><Icon name="down" />Giù</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm" onClick={() => { const c = newChapter(); update(d => { d.chapters.splice(ci + 1, 0, c) }); setSel({ kind: 'chapter', id: c.id }) }}><Icon name="plus" />Capitolo dopo</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm btn-danger" disabled={doc.chapters.length <= 1} onClick={() => {
              if (!confirm(`Eliminare il capitolo «${ch.title}» con tutte le sue sezioni?`)) return
              update(d => { d.chapters.splice(ci, 1) }); setSel(null)
            }}><Icon name="trash" />Elimina</button>
          </div>
        </div>
      )}
    </>
  )
}

/* ---------------------------------------------------------------- sezione */
function SectionPanel({ doc, update, canEdit, docId, setSel, ci, si }: P & { ci: number; si: number }) {
  const ch = doc.chapters[ci]!
  const s = ch.sections[si]!
  const L = s.layout
  const D = dims(doc)
  const [orn, setOrn] = useState(false)
  const setL = (fn: (l: typeof L) => void) => update(d => fn(d.chapters[ci]!.sections[si]!.layout))
  const two = doc.meta.format === 'a4o' ? ['2 colonne', '3 colonne'] : ['1 colonna', '2 colonne']
  return (
    <>
      <div className="insp__head"><span className="insp__crumb">{String(ci + 1).padStart(2, '0')} {ch.title}</span><h2>{s.title || 'Sezione senza titolo'}</h2></div>
      <label className="oe-field"><span className="oe-label">{doc.meta.kind === 'brochure' ? 'Titolo grande della pagina' : 'Titolo della sezione'}</span>
        <input className="oe-input" disabled={!canEdit} value={s.title} onChange={e => update(d => { d.chapters[ci]!.sections[si]!.title = e.target.value }, `sec-${s.id}`)} /></label>

      {doc.meta.kind === 'brochure' ? <BrochureLayout L={L} kicker={s.kicker ?? ''} chapter={ch.title} canEdit={canEdit} docId={docId}
        setKicker={v => update(d => { d.chapters[ci]!.sections[si]!.kicker = v }, `kick-${s.id}`)} setL={setL} /> :
      <div className="insp__group">
        <h3>Impaginazione</h3>
        <p className="hint">{TPL_NOTE[lookOf(s)] ?? TPL_NOTE.colonne} I template li sceglie il tool, in base al contenuto e al ritmo del documento: se cambi il testo, reimpagina da solo.</p>
        {L.evid && L.evid.length > 0 && <p className="hint">In questa sezione il tool ha messo un passaggio nel box lilla di evidenza.</p>}
        <ImageField label="Foto in fondo alla sezione (facoltativa)" optional docId={docId} canEdit={canEdit} use="banda" aspect={(D.PW + 6) / D.BAND}
          value={L.band} onChange={v => setL(l => { l.band = v; l.bandSlot = !!v; l.auto = false })} />
        <span className="hint">Foto al vivo in fondo all'ultima pagina della sezione (template T10). Aggiunta o tolta da te, il tool non la sposta più. Per una foto dentro il testo trascinala dal computer sulla pagina, oppure «Aggiungi sotto → Immagine» su un paragrafo.</span>
      </div>}
      {canEdit && (
        <div className="insp__group">
          <h3>{doc.meta.kind === 'brochure' ? 'Pagina' : 'Sezione'}</h3>
          <div className="insp__actions">
            <AddBlock onAdd={t => { const b = newBlock(t); update(d => { d.chapters[ci]!.sections[si]!.blocks.push(b) }); setSel({ kind: 'block', id: b.id }) }} label="Aggiungi contenuto in fondo" />
            <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={si === 0} onClick={() => update(d => move(d.chapters[ci]!.sections, si, -1))}><Icon name="up" />Su</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={si === ch.sections.length - 1} onClick={() => update(d => move(d.chapters[ci]!.sections, si, 1))}><Icon name="down" />Giù</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm" onClick={() => { const n = newSection(); update(d => { d.chapters[ci]!.sections.splice(si + 1, 0, n) }); setSel({ kind: 'section', id: n.id }) }}><Icon name="plus" />Sezione dopo</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm btn-danger" onClick={() => {
              if (!confirm(`Eliminare la sezione «${s.title}» e tutti i suoi contenuti?`)) return
              update(d => { d.chapters[ci]!.sections.splice(si, 1) }); setSel({ kind: 'chapter', id: ch.id })
            }}><Icon name="trash" />Elimina</button>
          </div>
        </div>
      )}
      {orn && <AssetGridPicker kind="illustrazione" title="Illustrazione pixel" value={L.ornament} onClose={() => setOrn(false)} onPick={id => { setL(l => { l.ornament = id }); setOrn(false) }} />}
    </>
  )
}

/* ---------------------------------------------------------------- bilancio: template scelto dal tool (solo lettura) */
const TPL_NOTE: Partial<Record<Look, string>> = {
  colonne: 'Template T06: titolo, lead e testo a 2 colonne (T08/T09 quando la sezione continua).',
  largo: 'Template T07: titolo, lead e testo a colonna unica, per elenchi, icone e tabelle larghe.',
  margine: 'Template T04: lettera, con la citazione nella colonna stretta e la firma in fondo.',
  numeri: 'Template T05: highlights, numeri chiave su fondo bluette.',
}
/* ---------------------------------------------------------------- bilancio: modalità della sezione (non più usato nell'interfaccia) */
const LOOKS: { v: Look; l: string; help: string }[] = [
  { v: 'colonne', l: 'Testo a colonne', help: 'Per i testi lunghi. Tabelle e box restano a tutta larghezza.' },
  { v: 'margine', l: 'Colonna con margine', help: 'Una colonna con il margine a sinistra, per citazioni brevi e illustrazioni: più aria, adatta ai testi brevi.' },
  { v: 'dato', l: 'Dato in apertura', help: 'Un numero del testo in grande sotto il titolo, con la sua frase.' },
  { v: 'card', l: 'Card', help: 'Le voci brevi (sottotitolo + testo, o punti elenco) diventano riquadri grigi affiancati.' },
  { v: 'citazione', l: 'Citazione grande', help: 'Le citazioni della sezione diventano grandi, a tutta larghezza.' },
  { v: 'numeri', l: 'Numeri chiave', help: 'Pagina viola con i numeri della tabella in grande (colonne: valore · descrizione) e il testo breve della sezione.' },
  { v: 'largo', l: 'Tutta larghezza', help: 'Per le sezioni fatte soprattutto di tabelle (indici GRI, allegati).' },
]
function LookPicker({ look, auto, canEdit, onPick, onAuto }: { look: Look; auto: boolean; canEdit: boolean; onPick: (v: Look) => void; onAuto: () => void }) {
  return (
    <div className="oe-field"><span className="oe-label">Modalità</span>
      <div className="pagetypes" role="radiogroup" aria-label="Modalità della sezione">
        {LOOKS.map(x => <button key={x.v} role="radio" aria-checked={look === x.v} disabled={!canEdit} className={`oe-btn oe-btn--sm ${look === x.v ? 'oe-btn--primary' : 'oe-btn--secondary'}`} onClick={() => onPick(x.v)}>{x.l}</button>)}
      </div>
      <span className="hint">{LOOKS.find(x => x.v === look)?.help}</span>
      <AutoNote auto={auto} canEdit={canEdit} onAuto={onAuto} />
    </div>
  )
}
function AutoNote({ auto, canEdit, onAuto }: { auto: boolean; canEdit: boolean; onAuto: () => void }) {
  return auto
    ? <span className="hint">Scelta dal tool in base al contenuto e al ritmo del documento. Se la cambi, resta come l'hai scelta tu.</span>
    : <span className="hint">Scelta da te: «Un'altra impaginazione» non la cambia. {canEdit && <button className="oe-btn oe-btn--ghost oe-btn--sm" style={{ padding: 0 }} onClick={onAuto}>Lascia scegliere al tool</button>}</span>
}

/* ---------------------------------------------------------------- brochure: tipo di pagina */
const PAGES: { v: PageType; l: string; help: string }[] = [
  { v: 'testo', l: 'Testo', help: 'Titolo e voci in griglia: ogni sottotitolo (in maiuscolo bluette) con il suo testo. Senza sottotitoli il testo va su una o due colonne.' },
  { v: 'card', l: 'Card', help: 'Riquadri grigi affiancati con icona, titolo e testo, su fondo a puntini. Usa la prima tabella (titolo · testo, icone dal box) o le coppie sottotitolo + testo.' },
  { v: 'colore', l: 'Colore', help: 'Pagina al vivo: foto (o bluette pieno) con il testo bianco a sinistra. Scegli una foto con il soggetto a destra.' },
  { v: 'prodotto', l: 'Prodotto', help: 'Testo a sinistra e un grande cerchio colorato a destra con la foto o il mockup. Sottotitoli = riga in maiuscolo; voci di elenco = tre punti in basso.' },
  { v: 'numeri', l: 'Numeri', help: 'Numeri grandi in fila (tabella: valore · unità · descrizione) e, se c\'è un\'immagine nella sezione, una fascia grigia con i loghi.' },
  { v: 'griglia', l: 'Griglia', help: 'Fino a otto voci su quattro colonne (titolo bluette e testo), su fondo a puntini: per progetti, casi, servizi.' },
  { v: 'citazione', l: 'Citazione', help: 'Una frase grande in serif. Le parti in grassetto diventano colorate.' },
]
function BrochureLayout({ L, kicker, chapter, canEdit, docId, setKicker, setL }: {
  L: Layout; kicker: string; chapter: string; canEdit: boolean; docId: string; setKicker: (v: string) => void; setL: (fn: (l: Layout) => void) => void
}) {
  const page = L.page ?? 'testo'
  const P = PAGES.find(x => x.v === page)!
  return (
    <div className="insp__group">
      <h3>Impaginazione</h3>
      <label className="oe-field"><span className="oe-label">Etichetta della chip</span>
        <input className="oe-input" disabled={!canEdit} value={kicker} placeholder={chapter} onChange={e => setKicker(e.target.value)} />
        <span className="hint">Il riquadro lime con la freccia sopra il titolo. Se è vuota uso il titolo del capitolo.</span></label>
      <div className="oe-field"><span className="oe-label">Tipo di pagina</span>
        <div className="pagetypes" role="radiogroup" aria-label="Tipo di pagina">
          {PAGES.map(x => <button key={x.v} role="radio" aria-checked={page === x.v} disabled={!canEdit} className={`oe-btn oe-btn--sm ${page === x.v ? 'oe-btn--primary' : 'oe-btn--secondary'}`} onClick={() => setL(l => { l.page = x.v; l.auto = false })}>{x.l}</button>)}
        </div>
        <span className="hint">{P.help}</span>
        <AutoNote auto={L.auto !== false} canEdit={canEdit} onAuto={() => setL(l => { l.auto = true })} /></div>
      {(page === 'colore' || page === 'prodotto') && (
        <ImageField label={page === 'colore' ? 'Foto della pagina (facoltativa)' : 'Foto o mockup nel cerchio'} optional docId={docId} canEdit={canEdit} use={page === 'colore' ? 'pagina' : 'cerchio'}
          aspect={page === 'colore' ? 309 / 183 : 1} value={L.band} onChange={v => setL(l => { l.band = v })} />
      )}
      {page === 'prodotto' && (
        <>
          <div className="oe-field"><span className="oe-label">Colore del cerchio</span>
            <Segment label="Colore del cerchio" value={L.circle ?? 'magenta'} onChange={v => canEdit && setL(l => { l.circle = v })}
              options={[{ v: 'magenta', l: 'Magenta' }, { v: 'verde', l: 'Verde' }, { v: 'bluette', l: 'Bluette' }, { v: 'lime', l: 'Lime' }]} />
            <span className="hint">Nelle brochure OE: magenta per Externalytics, verde per Sonar.</span></div>
          <div className="oe-field"><span className="oe-label">Immagine</span>
            <Segment label="Immagine nel cerchio" value={L.circleFit ?? 'ritaglia'} onChange={v => canEdit && setL(l => { l.circleFit = v })}
              options={[{ v: 'ritaglia', l: 'Ritagliata nel cerchio' }, { v: 'sopra', l: 'Sopra il cerchio (mockup)' }]} />
            <span className="hint">«Sopra il cerchio» è per i mockup con lo sfondo trasparente (PNG), come il portatile con la piattaforma.</span></div>
        </>
      )}
    </div>
  )
}

function AddBlock({ onAdd, label }: { onAdd: (t: Block['type'] | TextType) => void; label: string }) {
  return (
    <Menu button={(_, t) => <button className="oe-btn oe-btn--secondary oe-btn--sm" onClick={t}><Icon name="plus" />{label}</button>}>
      {close => (
        <>
          {TEXT_TYPES.map(o => <button key={o.v} className="menu__item" onClick={() => { close(); onAdd(o.v) }}>{o.l}</button>)}
          <div className="menu__sep" />
          <button className="menu__item" onClick={() => { close(); onAdd('table') }}>Tabella o box grafico<small>numeri chiave, linea del tempo, barre…</small></button>
          <button className="menu__item" onClick={() => { close(); onAdd('image') }}>Immagine</button>
        </>
      )}
    </Menu>
  )
}

/* ---------------------------------------------------------------- blocco */
function BlockPanel({ doc, update, canEdit, docId, setSel, onComment, ci, si, bi, focusNew, setFocusNew }: P & { ci: number; si: number; bi: number }) {
  const ch = doc.chapters[ci]!
  const s = ch.sections[si]!
  const b = s.blocks[bi]!
  const setB = <T extends Block>(fn: (x: T) => void, co?: string) => update(d => fn(d.chapters[ci]!.sections[si]!.blocks[bi] as T), co)
  const D = dims(doc)
  const isText = b.type !== 'table' && b.type !== 'image'

  const split = (before: string, after: string) => {
    const nb = { id: nid(), type: b.type === 'h4' || b.type === 'quote' ? 'p' : b.type, html: after } as Block
    update(d => {
      const blocks = d.chapters[ci]!.sections[si]!.blocks
      ;(blocks[bi] as { html: string }).html = before
      blocks.splice(bi + 1, 0, nb)
    })
    setFocusNew(nb.id)
    setSel({ kind: 'block', id: nb.id })
  }

  return (
    <>
      <div className="insp__head">
        <span className="insp__crumb">{String(ci + 1).padStart(2, '0')} {ch.title} › {s.title || 'sezione'}</span>
        <h2>{blockLabel(b)}</h2>
      </div>
      {doc.meta.kind !== 'brochure' && MOVABLE(b) && <GridPos b={b} cols={s.layout.cols} canEdit={canEdit}
        set={fn => setB(x => { fn(x) }, `pos-${b.id}`)} />}
      {isText && (
        <>
          <div className="oe-field"><span className="oe-label">Tipo</span>
            <Segment label="Tipo di testo" value={b.type as TextType} onChange={v => canEdit && setB(x => { (x as { type: string }).type = v })}
              options={TEXT_TYPES.map(t => ({ v: t.v, l: t.l }))} /></div>
          {canEdit ? (
            <RichText key={b.id} label="Testo" value={(b as { html: string }).html} short={b.type === 'h4'} autoFocus={focusNew === b.id}
              onChange={h => { setB(x => { (x as { html: string }).html = h }, `txt-${b.id}`); if (focusNew) setFocusNew(null) }} onSplit={split} />
          ) : <div className="rte"><div className="rte__area" dangerouslySetInnerHTML={{ __html: (b as { html: string }).html }} /></div>}
          {canEdit && <span className="hint">Invio = nuovo paragrafo · Maiusc+Invio = a capo · ⌘B = grassetto. Il corsivo non si usa nei report OE.</span>}
          {b.type === 'p' && bi === 0 && s.layout.cols !== 'w' && (
            <label className="oe-check"><input type="checkbox" disabled={!canEdit} checked={(b as { lead?: boolean }).lead !== false}
              onChange={e => setB(x => { (x as { lead?: boolean }).lead = e.target.checked })} /> Primo paragrafo in grande (attacco)</label>
          )}
        </>
      )}
      {b.type === 'table' && <TableEditor b={b} canEdit={canEdit} set={fn => setB<TableBlock>(fn, `tbl-${b.id}`)} />}
      {b.type === 'image' && (
        <>
          <ImageField label="Immagine" docId={docId} canEdit={canEdit} use="figura" aspect={1 / (b.ratio || 0.5625)}
            value={b.image} onChange={v => setB(x => { (x as typeof b).image = v })} />
          <div className="oe-field"><span className="oe-label">Proporzioni</span>
            <Segment label="Proporzioni" value={b.ratio} onChange={v => canEdit && setB(x => { (x as typeof b).ratio = v })}
              options={[{ v: 0.5625, l: '16:9' }, { v: 0.75, l: '4:3' }, { v: 0.4, l: 'Panoramica' }, { v: 1, l: 'Quadrata' }]} /></div>
          <label className="oe-field"><span className="oe-label">Didascalia</span>
            <input className="oe-input" disabled={!canEdit} value={b.caption} onChange={e => setB(x => { (x as typeof b).caption = e.target.value }, `cap-${b.id}`)} /></label>
        </>
      )}
      <div className="insp__group">
        <h3>Blocco</h3>
        <div className="insp__actions">
          <button className="oe-btn oe-btn--secondary oe-btn--sm" onClick={() => onComment(b.id)}><Icon name="comment" />Commenta</button>
          {canEdit && <>
            <AddBlock label="Aggiungi sotto" onAdd={t => { const n = newBlock(t); update(d => { d.chapters[ci]!.sections[si]!.blocks.splice(bi + 1, 0, n) }); setFocusNew(n.id); setSel({ kind: 'block', id: n.id }) }} />
            <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={bi === 0} onClick={() => update(d => move(d.chapters[ci]!.sections[si]!.blocks, bi, -1))}><Icon name="up" />Su</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm" disabled={bi === s.blocks.length - 1} onClick={() => update(d => move(d.chapters[ci]!.sections[si]!.blocks, bi, 1))}><Icon name="down" />Giù</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm" onClick={() => { const c = { ...clone(b), id: nid() }; update(d => { d.chapters[ci]!.sections[si]!.blocks.splice(bi + 1, 0, c) }); setSel({ kind: 'block', id: c.id }) }}><Icon name="copy" />Duplica</button>
            <button className="oe-btn oe-btn--ghost oe-btn--sm btn-danger" onClick={() => {
              const next = s.blocks[bi + 1] ?? s.blocks[bi - 1]
              update(d => { d.chapters[ci]!.sections[si]!.blocks.splice(bi, 1) })
              setSel(next ? { kind: 'block', id: next.id } : { kind: 'section', id: s.id })
            }}><Icon name="trash" />Elimina</button>
          </>}
        </div>
        <button className="oe-btn oe-btn--ghost oe-btn--sm" style={{ alignSelf: 'flex-start', padding: 0 }} onClick={() => setSel({ kind: 'section', id: s.id })}>Impaginazione della sezione «{s.title || 'senza titolo'}» <Icon name="arrow" /></button>
      </div>
    </>
  )
}

/* ---------------------------------------------------------------- ritocchi a mano sulla griglia */
function GridPos({ b, cols, canEdit, set }: { b: Block; cols: 1 | 2 | 'w'; canEdit: boolean; set: (fn: (x: Block) => void) => void }) {
  const P = b.pos ?? {}
  const space = P.space ?? 0
  const isMod = b.type === 'image' || b.type === 'quote' || b.type === 'table'
  const span = P.span ?? (isMod ? 2 : 1)
  const F = P.free
  if (F) return (
    <div className="insp__group">
      <h3>Posizione libera sulla pagina</h3>
      <p className="hint">Sta sopra la pagina, agganciato alla griglia: il testo sotto non si sposta. Trascinalo da «Sposta» per cambiare posto; la maniglia lime in basso a destra cambia la larghezza.</p>
      <div className="form-row">
        <label className="oe-field"><span className="oe-label">Spostamento orizzontale (mm)</span>
          <input className="oe-input" type="number" step="1" disabled={!canEdit} value={F.dx} onChange={e => set(x => { x.pos = { ...x.pos, free: { ...F, dx: Number(e.target.value) || 0 } } })} /></label>
        <label className="oe-field"><span className="oe-label">Spostamento verticale (mm)</span>
          <input className="oe-input" type="number" step="1" disabled={!canEdit} value={F.dy} onChange={e => set(x => { x.pos = { ...x.pos, free: { ...F, dy: Number(e.target.value) || 0 } } })} /></label>
      </div>
      <label className="oe-field"><span className="oe-label">Larghezza (mm)</span>
        <input className="oe-input" type="number" step="1" min={20} disabled={!canEdit} value={F.w} onChange={e => set(x => { x.pos = { ...x.pos, free: { ...F, w: Math.max(20, Number(e.target.value) || 20) } } })} /></label>
      <span className="hint">Le misure partono dall'angolo del blocco a cui è legato: se quel blocco cambia pagina, l'elemento lo segue.</span>
      <div><button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit} onClick={() => set(x => { if (x.pos) { const { free: _f, ...rest } = x.pos; x.pos = rest } })}>Rimetti nel testo</button></div>
    </div>
  )
  return (
    <div className="insp__group">
      <h3>Posizione sulla griglia</h3>
      <p className="hint">Trascinalo da «Sposta» in un punto qualsiasi della pagina: si aggancia alla griglia e resta lì. Con ⌥ (Alt) premuto si inserisce invece tra due blocchi del testo. Doppio clic su un testo per scriverci sopra, Canc per eliminarlo.</p>
      {cols === 2 && (
        <div className="oe-field"><span className="oe-label">Larghezza</span>
          <Segment label="Larghezza" value={span} onChange={v => canEdit && set(x => { x.pos = { ...x.pos, span: v as 1 | 2 } })}
            options={[{ v: 2, l: 'Tutta la gabbia' }, { v: 1, l: '1 colonna' }]} /></div>
      )}
      <div className="oe-field"><span className="oe-label">Spazio sopra</span>
        <div className="insp__actions" style={{ alignItems: 'center' }}>
          <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit || space <= 0} onClick={() => set(x => { x.pos = { ...x.pos, space: Math.max(0, space - 1) } })} aria-label="Una riga in meno">−</button>
          <span className="grid-val">{space === 1 ? '1 riga' : `${space} righe`}</span>
          <button className="oe-btn oe-btn--secondary oe-btn--sm" disabled={!canEdit || space >= 20} onClick={() => set(x => { x.pos = { ...x.pos, space: space + 1 } })} aria-label="Una riga in più">+</button>
        </div>
        <span className="hint">A passi di una riga di testo (14 pt), così resta allineato al resto della pagina.</span></div>
      {b.pos && (P.space || P.span) ? <div><button className="oe-btn oe-btn--ghost oe-btn--sm" style={{ padding: 0 }} disabled={!canEdit} onClick={() => set(x => { delete x.pos })}>Rimetti come lo propone il tool</button></div> : null}
    </div>
  )
}
