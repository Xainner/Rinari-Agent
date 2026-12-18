import { useCalmMotion } from '../lib/motion'
import { TitleTooltips } from './ui/title-tooltips'

/** La capa de títulos de la ventana principal, con «Reducir animaciones» del sistema y de la app. */
export default function AppTitleTooltips() {
  return <TitleTooltips calm={useCalmMotion()} />
}
