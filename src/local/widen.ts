interface Box { kind: string; x: number; y: number; w: number; h: number; html?: string }

/** Niente «scaletta»: un testo a una colonna occupa tutta la larghezza entro i margini. Il box si allarga fino al
    margine destro se alla sua destra, alla stessa altezza, non c'è niente (altra colonna, foto, box che lo contiene).
    I testi centrati o allineati a destra restano come sono. */
export function widenSingle(els: Box[], W: number, ML: number, MR: number) {
  const L = ML, R = W - MR
  for (const t of els) {
    if (t.kind !== 'text' && t.kind !== 'html') continue
    if (t.x < L - 0.5 || t.x + t.w >= R - 0.5 || t.x + t.w > R + 0.5) continue
    if (/text-align:\s*(center|right|end)/.test((t.html ?? '').slice(0, 600))) continue
    const right = t.x + t.w
    const blocked = els.some(o => o !== t && o.w < W * 0.9 && o.y < t.y + t.h - 0.5 && o.y + o.h > t.y + 0.5 && o.x + o.w > right + 0.5 && o.x < R)
    if (!blocked) t.w = Math.round((R - t.x) * 100) / 100
  }
}

