/**
 * Entrada de `hands.html` (idea-orbe.md §4.5): el marco de cada pantalla
 * (`?part=frame`) o la píldora con «Detener» (`?part=pill`).
 */
import React from 'react'
import ReactDOM from 'react-dom/client'

import '../styles/index.css'
import './hands.css'
import { handsBridge } from './bridge'
import { HandsApp } from './HandsApp'

const bridge = handsBridge()
const part = new URLSearchParams(window.location.search).get('part') === 'pill' ? 'pill' : 'frame'
const container = document.getElementById('hands-root') as HTMLElement
if (bridge) {
  ReactDOM.createRoot(container).render(
    <React.StrictMode>
      <HandsApp bridge={bridge} part={part} />
    </React.StrictMode>,
  )
}
