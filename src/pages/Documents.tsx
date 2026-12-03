import { useEffect, useRef, useState } from 'react'
import { ago, api } from '../api'
import { addTeam } from '../local/backend'
import { importFile } from '../local/file'
import { go, useSession } from '../App'
import type { Brand, DocRow, Fmt } from '../types'
import { BRANDS } from '../local/brand'
import Shell from '../ui/Shell'
import { Icon, Menu, Modal, Segment, useToast } from '../ui/ui'

export default function Documents() {
  const toast = useToast()
  const [docs, setDocs] = useState<DocRow[] | null>(null)
  const [dup, setDup] = useState<DocRow | null>(null)
  const fileIn = useRef<HTMLInputElement>(null)
  const openFile = async (f?: File | null) => {
    if (!f) return
    try {
      const r = await importFile(f)
      addTeam(r.team)
      const msg = { nuovo: `Aperto «${r.title}»`, aggiornato: `«${r.title}» aggiornato con le versioni del file`, 'gia-aggiornato': `«${r.title}» era già aggiornato: aggiunti solo i commenti nuovi`, copia: `Il file e la tua copia hanno versioni diverse: l'ho aperto come documento a parte` }[r.outcome]
      toast(msg)
      load()
    } catch (e) { toast((e as Error).message, true) }
  }
  const load = () => api.get<DocRow[]>('/documents').then(setDocs).catch(e => toast(e.message, true))
  useEffect(() => { load() }, [])

  const remove = async (d: DocRow) => {
    if (!confirm(`Eliminare «${d.title}» con tutte le versioni e i commenti? L'operazione non si può annullare.`)) return
    await api.del(`/documents/${d.id}`).catch(e => toast(e.message, true))
    load()
  }

  return (
    <>
      <Shell nav="documenti" eyebrow="Layout Designer" title="Documenti"
        actions={<><button className="oe-btn oe-btn--secondary oe-btn--sm" onClick={() => fileIn.current?.click()}>Apri un file .oe</button>
          <button className="oe-btn oe-btn--primary oe-btn--sm" onClick={() => go('/nuovo')}>Nuovo report <Icon name="arrow" /></button></>}>
      <main className="page">
        <div className="page-head">
          <div className="page-head__text">
            <span className="oe-tag-chip oe-tag-chip--lime" style={{ alignSelf: 'flex-start' }}>OpenEconomics Layout Designer</span>
            <h1>I tuoi documenti</h1>
            <p>Con «Nuovo report» un percorso guidato ti porta dal Word al PDF: scegli documento e brand, carichi testo e immagini, il tool impagina con i template del Report di Sostenibilità OE e controlla il risultato. Poi lo correggi nell'editor, salvi le versioni e lo condividi.</p>
            <p className="hint">Versione di prova senza server: i documenti restano in questo browser. Per lavorarci in più persone si usa il file .oe del documento, tenuto nella cartella condivisa del team (menu «File» dentro il documento).</p>
          </div>
          <div className="insp__actions">
            <input ref={fileIn} type="file" accept=".oe,application/json" hidden onChange={e => { openFile(e.target.files?.[0]); e.target.value = '' }} />
          </div>
        </div>

        {docs && docs.length === 0 && (
          <div className="empty">
            <h2>Nessun documento</h2>
            <p>Parti da un file Word con i titoli impostati con gli stili di Word (Titolo 1, Titolo 2…): diventano capitoli e sezioni. Se un collega ti ha passato un file .oe, aprilo con «Apri un file .oe».</p>
            <button className="oe-btn oe-btn--primary oe-btn--md" onClick={() => go('/nuovo')}>Crea il primo report <Icon name="arrow" /></button>
          </div>
        )}
        {docs && docs.length > 0 && (
          <div className="oe-table__wrap">
            <table className="oe-table doclist">
              <thead><tr><th>Documento</th><th>Tipo</th><th>Ultima modifica</th><th>Versione</th><th>Commenti aperti</th><th><span className="sr-only">Azioni</span></th></tr></thead>
              <tbody>
                {docs.map(d => (
                  <tr key={d.id}>
                    <td><a href={`#/doc/${d.id}`}>{d.title}</a><div className="muted">creato da {d.author}</div></td>
                    <td className="muted">{d.kind === 'brochure' ? 'Brochure' : `Bilancio · ${d.format === 'a4o' ? 'A4 orizzontale' : 'A4 verticale'}`}<div>{BRANDS[d.brand ?? 'oe'].label}</div></td>
                    <td className="muted">{ago(d.updated_at)}</td>
                    <td className="muted">v{d.head}</td>
                    <td>{d.open_comments > 0 ? <span className="oe-badge oe-badge--info">{d.open_comments}</span> : <span className="muted">—</span>}</td>
                    <td>
                      <div className="doclist__actions">
                        <button className="oe-btn oe-btn--secondary oe-btn--sm" onClick={() => go(`/doc/${d.id}`)}>Apri</button>
                        <Menu button={(_, t) => <button className="iconbtn" onClick={t} aria-label={`Altre azioni su ${d.title}`}>⋯</button>}>
                          {close => (
                            <>
                              <button className="menu__item" onClick={() => { close(); setDup(d) }}>Duplica<small>anche in un altro formato o brand</small></button>
                              <button className="menu__item btn-danger" onClick={() => { close(); remove(d) }}>Elimina da questo browser</button>
                            </>
                          )}
                        </Menu>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
      </Shell>
      {dup && <Duplicate doc={dup} onClose={() => { setDup(null); load() }} />}
    </>
  )
}

function Duplicate({ doc, onClose }: { doc: DocRow; onClose: () => void }) {
  const { me } = useSession()
  const toast = useToast()
  const [title, setTitle] = useState(`${doc.title} (copia)`)
  const [format, setFormat] = useState<Fmt>(doc.format)
  const [brand, setBrand] = useState<Brand>(doc.brand ?? 'oe')
  const run = async () => {
    try {
      const r = await api.post<{ id: string }>(`/documents/${doc.id}/duplicate`, { title, format, brand })
      go(`/doc/${r.id}`)
    } catch (e) { toast((e as Error).message, true) }
  }
  return (
    <Modal title="Duplica documento" onClose={onClose}
      foot={<><button className="oe-btn oe-btn--ghost oe-btn--md" onClick={onClose}>Annulla</button><button className="oe-btn oe-btn--primary oe-btn--md" onClick={run}>Duplica <Icon name="arrow" /></button></>}>
      <label className="oe-field"><span className="oe-label">Titolo</span><input className="oe-input" value={title} onChange={e => setTitle(e.target.value)} /></label>
      {doc.kind !== 'brochure' && <div className="oe-field"><span className="oe-label">Formato</span>
        <Segment label="Formato" value={format} onChange={setFormat} options={Object.entries(me.formats).map(([v, l]) => ({ v: v as Fmt, l }))} /></div>}
      <div className="oe-field"><span className="oe-label">Brand</span>
        <Segment label="Brand" value={brand} onChange={setBrand} options={(Object.keys(BRANDS) as Brand[]).map(b => ({ v: b, l: BRANDS[b].label }))} /></div>
      <p className="hint">La copia parte dall'ultima versione salvata, con le stesse foto. Versioni e commenti restano sull'originale.</p>
    </Modal>
  )
}
