/**
 * Entrada de la página del orbe (`orb.html`, idea-orbe.md §3). Es una página
 * aparte de la app: su propio preload, sus propios canales y nada de Engine.
 */
import React from 'react'
import ReactDOM from 'react-dom/client'

import '../styles/index.css'
import './sphere.css'
import './orb.css'
import { orbBridge } from './bridge'
import { OrbApp } from './OrbApp'

const bridge = orbBridge()
const container = document.getElementById('orb-root') as HTMLElement
if (bridge) {
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <OrbApp bridge={bridge} />
    </React.StrictMode>,
  )
}
