import type { ReactNode } from 'react'
import Wordmark from '@ds/components/Wordmark'
import { go, useSession } from '../App'
import { Icon, Menu, initials } from './ui'

export type NavKey = 'documenti' | 'nuovo' | 'persone' | null

const NAV: { k: Exclude<NavKey, null>; l: string; to: string; icon: string }[] = [
  { k: 'documenti', l: 'Documenti', to: '/', icon: 'doc' },
  { k: 'nuovo', l: 'Nuovo report', to: '/nuovo', icon: 'plus' },
  { k: 'persone', l: 'Colleghi', to: '/persone', icon: 'user' },
]

/** Guscio dell'app (DS: .oe-shell): navigazione verticale a sinistra (.oe-dashnav), barra in alto nell'area
    principale (.oe-topbar, filetto lime) e contenuto a tutta larghezza della colonna principale.
    `side` aggiunge alla navigazione un blocco proprio della pagina (nell'editor: la struttura del documento). */
export default function Shell({ nav, side, eyebrow, title, actions, children, flush }: {
  nav: NavKey; side?: ReactNode; eyebrow: ReactNode; title: ReactNode; actions?: ReactNode; children: ReactNode
  /** contenuto senza margini interni (editor) */
  flush?: boolean
}) {
  const { me } = useSession()
  return (
    <div className="oe-shell app-shell">
      <nav className="oe-dashnav app-nav" aria-label="Navigazione principale">
        <a className="oe-logo-link app-nav__logo" href="#/" aria-label="OpenEconomics Layout Designer: documenti">
          <Wordmark />
        </a>
        <div className="app-nav__group">
          <div className="oe-dashnav__title">Layout Designer</div>
          {NAV.map(n => (
            <a key={n.k} href={`#${n.to}`} className={`oe-dashnav__item${nav === n.k ? ' is-active' : ''}`} aria-current={nav === n.k ? 'page' : undefined}>
              <Icon name={n.icon} />{n.l}
            </a>
          ))}
        </div>
        {side && <div className="app-nav__side">{side}</div>}
        <div className="app-nav__foot">
          <Menu panelClass="menu__panel--up" button={(_, t) => (
            <button className="app-nav__me" onClick={t} aria-label={`Profilo di ${me.name}`}>
              <span className="avatar">{initials(me.name)}</span><span>{me.name}</span>
            </button>
          )}>
            {close => (
              <>
                <div className="menu__head">{me.name}</div>
                <button className="menu__item" onClick={() => { close(); go('/persone') }}>Il tuo nome e i colleghi<small>per firmare e per le @menzioni</small></button>
              </>
            )}
          </Menu>
        </div>
      </nav>
      <div className="oe-shell__main app-main">
        <header className="oe-topbar app-bar">
          <div className="app-bar__crumb">
            <span className="oe-topbar__eyebrow">{eyebrow}</span>
            <h1 className="oe-topbar__title app-bar__title">{title}</h1>
          </div>
          {actions && <div className="oe-topbar__actions app-bar__actions">{actions}</div>}
        </header>
        <div className={flush ? 'app-content app-content--flush' : 'app-content'}>{children}</div>
      </div>
    </div>
  )
}
