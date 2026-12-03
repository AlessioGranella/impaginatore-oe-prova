import { useEffect, useRef, useState } from 'react'
import { api, assetUrl, nid } from '../api'
import { printCanvas } from '../editor/CanvasEditor'
import { go, useSession } from '../App'
import type { Brand, Doc, DocFull, Fmt, ImageRef, Kind } from '../types'
import { CANVAS_V } from '../types'
import { BRANDS } from '../local/brand'
import { isTemi, zoneOf } from '../local/engine'
import { lookOf } from '../local/regista'
import { analyzePhoto } from '../local/photo'
import { design, summary, type DesignResult } from '../local/designer'
import type { Placement } from '../local/place'
import LivePreview, { type LivePreviewHandle } from '../editor/LivePreview'
import { PhotoDrop, PhotoReport } from '../editor/PhotoReport'
import Shell from '../ui/Shell'
import { Icon, SideResizer, Segment, useToast } from '../ui/ui'

/* Wizard «Nuovo report»: accompagna dalla scelta del documento al PDF.
   L'utente carica testo e immagini e sostituisce le foto; i template di pagina li sceglie solo il tool. */

const STEPS = ['Documento', 'Testo', 'Struttura', 'Immagini', 'Impaginazione', 'Esporta'] as const
const KINDS: { v: Kind; l: string; d: string; f: string }[] = [
  { v: 'bilancio', l: 'Report o bilancio di sostenibilità', d: 'Copertina, sommario, aperture dei capitoli con l\'animale, pagine interne impaginate dal tool con i template del Report di Sostenibilità OE.', f: 'A4 verticale o orizzontale' },
  { v: 'brochure', l: 'Brochure', d: 'Sul modello delle brochure OpenEconomics, Externalytics e Sonar: una pagina per ogni sezione.', f: 'Orizzontale 303 × 177 mm' },
]
export const TPL_NAMES: Record<string, string> = {
  T01: 'Copertina', T02: 'Sommario', T03: 'Apertura di capitolo', T04: 'Lettera', T05: 'Highlights',
  T06: 'Sezione a 2 colonne', T07: 'Sezione a colonna unica', T08: 'Nuova sezione a metà pagina', T09: 'Continuazione',
  T10: 'Chiusura con foto', T11: 'Temi materiali', T12: 'Infografica', T13: 'Indice GRI', T14: 'Allegati', T15: 'Retro',
}
const LOGO = (b: Brand) => `${import.meta.env.BASE_URL}render/logos/${BRANDS[b].dir}logo-white.svg`

/** Come il tool ha letto ogni sezione del Word (e quale template userà). */
function partOf(doc: Doc, ci: number, si: number): { l: string; t: string } {
  const ch = doc.chapters[ci]!, s = ch.sections[si]!
  const z = zoneOf(ch.title)
  if (z === 'gri') return { l: 'Indice dei contenuti GRI', t: 'T13' }
  if (z === 'allegati') return { l: 'Allegati, tabelle dati', t: 'T14' }
  if (s.blocks.some(b => b.type === 'sign')) return { l: 'Lettera con firma', t: 'T04' }
  if (s.layout.mode === 'highlights') return { l: 'Highlights, numeri chiave', t: 'T05' }
  if (s.blocks.some(b => b.type === 'table' && isTemi(b))) return { l: 'Temi materiali', t: 'T11' }
  if (s.blocks.some(b => b.type === 'table' && b.view !== 'tabella')) return { l: 'Testo con infografica', t: 'T12' }
  return lookOf(s) === 'largo' ? { l: 'Testo a colonna unica', t: 'T07' } : { l: 'Testo', t: 'T06' }
}

export default function Wizard() {
  const { me } = useSession()
  const toast = useToast()
  const [step, setStep] = useState(0)
  const [kind, setKind] = useState<Kind>('bilancio')
  const [brand, setBrand] = useState<Brand>('oe')
  const [title, setTitle] = useState('')
  const [format, setFormat] = useState<Fmt>('a4v')
  const [file, setFile] = useState<File | null>(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [id, setId] = useState<string | null>(null)
  const [head, setHead] = useState(0)
  const [doc, setDoc] = useState<Doc | null>(null)
  const [report, setReport] = useState<Record<string, any> | null>(null)
  const [photos, setPhotos] = useState<File[]>([])
  const [placements, setPlacements] = useState<Placement[] | null>(null)
  const [result, setResult] = useState<DesignResult | null>(null)
  const [stepMsg, setStepMsg] = useState('')
  const [far, setFar] = useState(0) // passo più avanti raggiunto
  useEffect(() => { setFar(f => Math.max(f, step)) }, [step])
  const preview = useRef<LivePreviewHandle>(null)
  const wordIn = useRef<HTMLInputElement>(null)

  /** salva il documento come nuova versione (il wizard lavora sempre sull'ultima) */
  const save = async (data: Doc, message: string) => {
    if (!id) return
    const r = await api.post<{ number: number }>(`/documents/${id}/versions`, { data, message, base: head })
    setHead(r.number)
    setDoc(data)
  }

  /* ---------------------------------------------------------------- passo 2 → 3: import del Word */
  const importWord = async () => {
    if (!file) return
    setBusy('Leggo il Word e riconosco la struttura…'); setErr('')
    const fd = new FormData()
    fd.append('file', file); fd.append('title', title); fd.append('format', format); fd.append('kind', kind); fd.append('brand', brand)
    try {
      const r = await api.form<{ id: string; report: Record<string, any> }>('/documents', fd)
      const d = await api.get<DocFull>(`/documents/${r.id}`)
      setId(r.id); setHead(d.head); setDoc(d.data); setReport(r.report)
      setResult(null); setPlacements(null)
      setStep(2)
    } catch (e) { setErr((e as Error).message) } finally { setBusy('') }
  }

  /* ---------------------------------------------------------------- passo 4: foto */
  const placeAll = async (): Promise<boolean> => {
    if (!id || !doc || !photos.length) return true
    setBusy('Guardo le foto e le sistemo…')
    try {
      const fd = new FormData()
      fd.append('data', JSON.stringify(doc)); fd.append('onlyEmpty', '1')
      for (const f of photos) fd.append('photos', f)
      const r = await api.form<{ data: Doc; placements: Placement[] }>(`/documents/${id}/place`, fd)
      await save(r.data, `Foto sistemate dal tool (${photos.length})`)
      setPlacements(r.placements); setPhotos([]); setResult(null)
      return true
    } catch (e) { toast((e as Error).message, true); return false } finally { setBusy('') }
  }
  /** sostituisce la foto di un posto: stesso posto, ritaglio di nuovo centrato sul soggetto */
  const replace = async (slot: Slot, f: File) => {
    if (!id || !doc) return
    setBusy('Carico la foto…')
    try {
      const fd = new FormData(); fd.append('file', f)
      const a = await api.form<{ id: string }>(`/documents/${id}/assets`, fd)
      const info = await analyzePhoto(f)
      const ref: ImageRef = { asset: a.id, cx: info.cx, cy: info.cy, zoom: 1 }
      const d: Doc = JSON.parse(JSON.stringify(doc))
      slot.set(d, ref)
      await save(d, `Foto sostituita: ${slot.label}`)
      setResult(null)
      toast(`Foto sostituita: ${slot.label}`)
    } catch (e) { toast((e as Error).message, true) } finally { setBusy('') }
  }

  /* ---------------------------------------------------------------- passo 5: il tool impagina e si controlla */
  const runDesign = async () => {
    if (!doc || !preview.current) return
    setBusy('Impagino…')
    try {
      const r = await design(doc, d => preview.current!.render(d), setStepMsg)
      // modifica libera di default: le pagine impaginate diventano tavole con elementi separati
      setStepMsg('Preparo le pagine da modificare…')
      const caps = await preview.current!.capture(r.doc)
      const withCanvas: Doc = { ...r.doc, canvas: { created: Date.now(), v: CANVAS_V, pages: caps.map(p => ({ id: nid(), w: p.w, h: p.h, bg: p.bg, tpl: p.tpl, sec: p.sec, els: p.els.map(e => ({ ...e, id: nid() })) })) } }
      await save(withCanvas, 'Impaginato e controllato dal tool')
      setResult({ ...r, doc: withCanvas })
    } catch (e) { toast((e as Error).message, true) } finally { setBusy(''); setStepMsg('') }
  }
  useEffect(() => { if (step === 4 && !result && !busy) { const t = setTimeout(runDesign, 300); return () => clearTimeout(t) } }, [step, result])

  const print = async (mode: 'digital' | 'print') => {
    if (!doc || !preview.current) return
    setBusy(mode === 'print' ? 'Preparo il PDF per la stampa…' : 'Preparo il PDF digitale…')
    try { if (doc.canvas) await printCanvas(doc, mode === 'print' ? 300 : 150); else await preview.current.print(doc, mode) } catch (e) { toast((e as Error).message, true) } finally { setBusy('') }
  }

  /* ---------------------------------------------------------------- navigazione tra i passi */
  const canNext = [!!kind && !!brand, !!file, !!doc, !!doc, !!result, false][step]
  const next = async () => {
    // foto caricate ma non ancora sistemate: il tool le sistema prima di impaginare
    if (step === 3 && photos.length) { if (await placeAll()) setStep(4); return }
    if (step === 1) { if (id) setStep(2); else importWord(); return } // stesso Word già letto: niente documento doppio
    setStep(s => Math.min(s + 1, STEPS.length - 1))
  }
  const reached = far
  const pickWord = (f?: File | null) => {
    if (!f) return
    if (!f.name.toLowerCase().endsWith('.docx')) { setErr('Serve un file Word .docx'); return }
    if (id) { setId(null); setDoc(null); setReport(null); setResult(null); setFar(1) } // Word nuovo: si riparte dalla struttura
    setErr(''); setFile(f)
  }

  const sum = result ? summary(result.out.info) : null
  return (
    <Shell nav="nuovo" eyebrow="Nuovo report" title={doc?.meta.title || title || 'Crea un nuovo documento'}
      actions={id ? <button className="oe-btn oe-btn--ghost oe-btn--sm" onClick={() => go(`/doc/${id}`)}>Apri nell'editor</button> : undefined}>
      <div className="wz">
        <ol className="wz__steps" aria-label="Passaggi">
          {STEPS.map((s, i) => {
            const state = i === step ? 'is-current' : i < reached ? 'is-done' : ''
            const open = i <= reached && !busy
            return (
              <li key={s} className={state} aria-current={i === step ? 'step' : undefined}>
                <button className="wz__step" disabled={!open || i === step} onClick={() => setStep(i)}>
                  <span className="wz__n">{i !== step && i < reached ? <Icon name="check" /> : i + 1}</span>
                  <span className="wz__l">{s}</span>
                </button>
              </li>
            )
          })}
        </ol>

        <div className="wz__body">
          {/* 1 ------------------------------------------------------------ documento */}
          {step === 0 && (
            <section className="wz__q">
              <h2 className="wz__h">Che documento devi fare?</h2>
              <div className="choices" role="radiogroup" aria-label="Tipo di documento">
                {KINDS.map(k => (
                  <button key={k.v} role="radio" aria-checked={kind === k.v} className={`choice${kind === k.v ? ' is-on' : ''}`} onClick={() => setKind(k.v)}>
                    <span className={`choice__thumb choice__thumb--${k.v}`} aria-hidden="true"><i /><i /><i /></span>
                    <b>{k.l}</b><span>{k.d}</span><small>{k.f}</small>
                  </button>
                ))}
              </div>
              <h2 className="wz__h">Con quale brand?</h2>
              <div className="choices choices--3" role="radiogroup" aria-label="Brand">
                {(Object.keys(BRANDS) as Brand[]).map(b => {
                  const B = BRANDS[b]
                  return (
                    <button key={b} role="radio" aria-checked={brand === b} className={`choice${brand === b ? ' is-on' : ''}`} onClick={() => setBrand(b)}>
                      <span className="choice__logo" style={{ background: B.vars['--b700'] }}><img src={LOGO(b)} alt={B.label} /></span>
                      <b>{B.label}</b><span>{B.note}</span>
                    </button>
                  )
                })}
              </div>
              <div className="form-row">
                <label className="oe-field"><span className="oe-label">Titolo (facoltativo)</span>
                  <input className="oe-input" value={title} onChange={e => setTitle(e.target.value)} placeholder="Se lo lasci vuoto uso il titolo del Word" /></label>
                {kind === 'bilancio' && (
                  <div className="oe-field"><span className="oe-label">Formato</span>
                    <Segment label="Formato" value={format} onChange={setFormat} options={Object.entries(me.formats).map(([v, l]) => ({ v: v as Fmt, l }))} /></div>
                )}
              </div>
            </section>
          )}

          {/* 2 ------------------------------------------------------------ testo */}
          {step === 1 && (
            <section className="wz__q">
              <h2 className="wz__h">Carica il Word con il testo</h2>
              <p>Il tool legge i titoli del Word: lo stile «Titolo» è la copertina, Titolo 1 un capitolo (con la sua apertura), Titolo 2 una sezione. Riconosce da solo lettera, highlights, temi materiali, indice GRI e allegati.</p>
              <div className={`drop${over ? ' is-over' : ''}`} role="button" tabIndex={0}
                onClick={() => wordIn.current?.click()} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') wordIn.current?.click() }}
                onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
                onDrop={e => { e.preventDefault(); setOver(false); pickWord(e.dataTransfer.files[0]) }}>
                <strong>{file ? file.name : 'Trascina qui il Word del testo'}</strong>
                <span>{file ? 'Clicca per sceglierne un altro' : 'oppure clicca per sceglierlo dal computer · solo .docx'}</span>
                <input ref={wordIn} type="file" accept=".docx" hidden onChange={e => { pickWord(e.target.files?.[0]); e.target.value = '' }} />
              </div>
              {err && <div className="form-error" role="alert">{err}</div>}
            </section>
          )}

          {/* 3 ------------------------------------------------------------ struttura */}
          {step === 2 && doc && report && (
            <section className="wz__q">
              <h2 className="wz__h">Ecco come ho letto il Word</h2>
              <div className="report">
                <div><b>{report.capitoli}</b><span>capitoli</span></div>
                <div><b>{report.sezioni}</b><span>sezioni</span></div>
                <div><b>{report.paragrafi}</b><span>paragrafi</span></div>
                <div><b>{report.tabelle}</b><span>tabelle e box</span></div>
              </div>
              <div className="oe-table__wrap">
                <table className="oe-table wz-struct">
                  <thead><tr><th>Capitolo</th><th>Sezione</th><th>Riconosciuta come</th><th>Template</th></tr></thead>
                  <tbody>
                    {doc.chapters.flatMap((ch, ci) => ch.sections.map((s, si) => {
                      const p = partOf(doc, ci, si)
                      return (
                        <tr key={s.id}>
                          <td>{si === 0 ? <><span className="wz-num">{String(ci + 1).padStart(2, '0')}</span> {ch.title}</> : ''}</td>
                          <td>{s.title || <span className="muted">senza titolo</span>}</td>
                          <td>{p.l}</td>
                          <td><span className="oe-tag-chip">{p.t}</span></td>
                        </tr>
                      )
                    }))}
                  </tbody>
                </table>
              </div>
              <p className="hint">Copertina (T01), sommario (T02), aperture dei capitoli (T03) e retro (T15) li aggiunge il tool. Il template indicato è il punto di partenza: quando impagina, il tool usa anche T08, T09 e T10 in base a come cade il testo. Se un capitolo o una sezione non torna, correggi gli stili dei titoli nel Word e ricaricalo dal passo «Testo».</p>
            </section>
          )}

          {/* 4 ------------------------------------------------------------ immagini */}
          {step === 3 && doc && id && (
            <section className="wz__q">
              <h2 className="wz__h">Carica le immagini</h2>
              <p>Carica tutte le foto insieme: il tool mette gli animali in copertina e nelle aperture dei capitoli e le foto d'ambiente in fondo alle sezioni, con il ritaglio centrato sul soggetto. Dopo puoi sostituire qualsiasi foto.</p>
              <PhotoDrop files={photos} setFiles={setPhotos} />
              <div><button className="oe-btn oe-btn--primary oe-btn--md" disabled={!photos.length || !!busy} onClick={placeAll}>{busy ? busy : 'Guarda dove le metto'}</button></div>
              {photos.length > 0 && <p className="hint">Se premi «Impagina» le sistemo comunque io prima di impaginare.</p>}
              {placements && <PhotoReport items={placements} />}
              <h3 className="wz__h3">Le foto del documento</h3>
              <SlotGrid doc={doc} onReplace={replace} busy={!!busy} />
            </section>
          )}

          {/* 5-6 ---------------------------------------------------------- impaginazione ed esportazione */}
          {(step === 4 || step === 5) && doc && (
            <section className="wz-layout">
              <div className="wz-layout__pv">
                <LivePreview ref={preview} selId={null} onPick={() => {}} pins={[]} marks={[]} onPin={() => {}} onTextSel={() => {}}
                  busy={!!busy} info={result ? `${result.out.pages} pagine` : 'Preparo l\'anteprima…'} stale={false} warnings={[]} onFit={() => {}} fitting={false}
                  onGoSection={() => {}} onRefresh={() => {}} brochure={doc.meta.kind === 'brochure'} />
              </div>
              <SideResizer />
              <aside className="wz-layout__side">
                {step === 4 && (
                  <>
                    <h2 className="wz__h">Impaginazione</h2>
                    {!result && <><p>{stepMsg || 'Il tool sceglie i template, impagina e poi riguarda le pagine come farebbe un graphic designer.'}</p><div className="progress"><i /></div></>}
                    {result && sum && (
                      <>
                        {id && (
                          <div className="wz-edit">
                            <p>L'impaginazione è pronta. Da qui la modifichi liberamente, come in Canva: sposti, ridimensioni, scrivi, aggiungi e togli testi e immagini.</p>
                            <button className="oe-btn oe-btn--primary oe-btn--md" onClick={() => go(`/doc/${id}`)}>Modifica il documento <Icon name="arrow" /></button>
                          </div>
                        )}
                        <div className="report report--2">
                          <div><b>{result.out.pages}</b><span>pagine</span></div>
                          <div><b>{Object.keys(sum.byTpl).length}</b><span>template usati</span></div>
                        </div>
                        <div className="insp__group">
                          <h3>Cosa ha corretto il tool</h3>
                          {result.log.length ? result.log.map(l => <p key={l} className="wz-log"><Icon name="check" />{l}</p>) : <p className="hint">Niente da correggere: le pagine erano già a posto.</p>}
                        </div>
                        <div className="insp__group">
                          <h3>Controllo finale</h3>
                          {sum.issues.length
                            ? <>{sum.issues.map(i => <p key={`${i.page}-${i.text}`} className="wz-issue"><span className="oe-badge oe-badge--warning">p. {i.page}</span>{i.text}</p>)}
                              <p className="hint">Sono i punti che il tool non è riuscito a sistemare da solo: di solito si risolvono accorciando o allungando di poco il testo nell'editor.</p></>
                            : <p className="wz-log"><Icon name="check" />Nessun difetto: niente pagine quasi vuote, titoli da soli in fondo o lunghe pagine di solo testo.</p>}
                        </div>
                        <div className="insp__group">
                          <h3>Template usati</h3>
                          <div className="wz-tpls">
                            {Object.entries(sum.byTpl).sort(([a], [b]) => a.localeCompare(b)).map(([t, ps]) => (
                              <div key={t} className="wz-tpl"><span className="oe-tag-chip">{t}</span><span>{TPL_NAMES[t]}</span><small>{ps.length === 1 ? `p. ${ps[0]}` : `${ps.length} pagine`}</small></div>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </>
                )}
                {step === 5 && (
                  <>
                    <h2 className="wz__h">Esporta</h2>
                    <div className="wz-out">
                      <div className="wz-out__item">
                        <b>PDF digitale</b>
                        <span>Per web ed email: colori RGB, indice e rimandi cliccabili.</span>
                        <button className="oe-btn oe-btn--primary oe-btn--md" disabled={!!busy} onClick={() => print('digital')}><Icon name="download" />Scarica il PDF digitale</button>
                      </div>
                      <div className="wz-out__item">
                        <b>PDF per la stampa</b>
                        <span>Abbondanze di 3 mm, crocini di taglio e immagini a 300 ppi. Nella versione di prova i colori restano RGB: la conversione in CMYK con i valori del Brand Manual la fa la versione con server.</span>
                        <button className="oe-btn oe-btn--secondary oe-btn--md" disabled={!!busy} onClick={() => print('print')}><Icon name="download" />Scarica il PDF per la stampa</button>
                      </div>
                      <div className="wz-out__item">
                        <b>Modificabile su Canva</b>
                        <span>Il caricamento diretto sul tuo profilo Canva richiede il collegamento all'account, che arriva con la versione con server. Per ora: scarica il PDF digitale e in Canva scegli «Importa file»; Canva lo apre come design modificabile.</span>
                        <button className="oe-btn oe-btn--secondary oe-btn--md" disabled>Apri in Canva (con il server)</button>
                      </div>
                    </div>
                    <p className="hint">Nella finestra di stampa scegli «Salva come PDF» e lascia attiva «Grafica di sfondo». Usa Chrome o Edge.</p>
                    {id && <button className="oe-btn oe-btn--ghost oe-btn--md" onClick={() => go(`/doc/${id}`)}>Continua nell'editor: testi, foto e commenti <Icon name="arrow" /></button>}
                  </>
                )}
              </aside>
            </section>
          )}
        </div>

        <footer className="wz__foot">
          {busy && step < 4 && <span className="wz__busy">{busy}</span>}
          <div className="wz__nav">
            {step > 0 && <button className="oe-btn oe-btn--ghost oe-btn--md" disabled={!!busy} onClick={() => setStep(s => s - 1)}><Icon name="back" />Indietro</button>}
            {step < STEPS.length - 1 && (
              <button className="oe-btn oe-btn--primary oe-btn--md" disabled={!canNext || !!busy} onClick={next}>
                {step === 1 ? (busy ? 'Leggo il Word…' : id ? 'Avanti' : 'Leggi il Word') : step === 3 ? 'Impagina' : 'Avanti'} <Icon name="arrow" />
              </button>
            )}
          </div>
        </footer>
      </div>
    </Shell>
  )
}

/* ---------------------------------------------------------------- posti delle foto */
interface Slot { key: string; label: string; kind: string; ref: ImageRef | null; set: (d: Doc, r: ImageRef) => void }
function slotsOf(doc: Doc): Slot[] {
  const out: Slot[] = [{ key: 'cover', label: 'Copertina', kind: 'Animale · T01', ref: doc.cover.image, set: (d, r) => { d.cover.image = r } }]
  doc.chapters.forEach((ch, ci) => {
    out.push({ key: ch.id, label: `Apertura ${String(ci + 1).padStart(2, '0')} · ${ch.title}`, kind: 'Animale · T03', ref: ch.image, set: (d, r) => { d.chapters[ci]!.image = r } })
    ch.sections.forEach((s, si) => {
      if (s.layout.band || s.layout.bandSlot) out.push({ key: s.id, label: s.title || ch.title, kind: 'Ambiente · T10', ref: s.layout.band ?? null, set: (d, r) => { d.chapters[ci]!.sections[si]!.layout.band = r } })
    })
  })
  return out
}
function SlotGrid({ doc, onReplace, busy }: { doc: Doc; onReplace: (s: Slot, f: File) => void; busy: boolean }) {
  const slots = slotsOf(doc)
  return (
    <div className="slots">
      {slots.map(s => (
        <div key={s.key} className="slot">
          <div className="slot__img">
            {s.ref ? <img src={assetUrl(s.ref.asset, true)} alt="" style={{ objectPosition: `${Math.round(s.ref.cx * 100)}% ${Math.round(s.ref.cy * 100)}%` }} />
              : <span>Nessuna foto</span>}
          </div>
          <div className="slot__txt"><b>{s.label}</b><small>{s.kind}</small></div>
          <label className={`oe-btn oe-btn--secondary oe-btn--sm${busy ? ' is-disabled' : ''}`}>
            <Icon name="image" />{s.ref ? 'Sostituisci' : 'Carica'}
            <input type="file" accept="image/*" hidden disabled={busy} onChange={e => { const f = e.target.files?.[0]; if (f) onReplace(s, f); e.target.value = '' }} />
          </label>
        </div>
      ))}
    </div>
  )
}
