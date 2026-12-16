import { WAKE_FRAME_BYTES, WAKE_FRAME_SAMPLES } from '../../shared/wake'
import { WakePipeline } from './pipeline'

/**
 * El proceso del detector de «Oye Rinari» (`utilityProcess`). Carga los tres
 * modelos verificados y puntúa cada bloque de 80 ms; responde a cada bloque
 * para que main sepa cuándo puede mandar el siguiente.
 */
const parent = process.parentPort
let pipeline: WakePipeline | null = null
let threshold = 0.995
let busy = false

parent?.on('message', async ({ data }) => {
  try {
    if (data?.type === 'init') {
      threshold = data.threshold
      pipeline = await WakePipeline.load(data.directory)
      parent.postMessage({ type: 'ready' })
    } else if (data?.type === 'frame' && pipeline && !busy) {
      if (!(data.pcm instanceof ArrayBuffer) || data.pcm.byteLength !== WAKE_FRAME_BYTES) return
      busy = true
      if (data.reset) pipeline.reset()
      const { score } = await pipeline.process(new Int16Array(data.pcm, 0, WAKE_FRAME_SAMPLES))
      busy = false
      parent.postMessage({ type: 'frame', wake: score >= threshold, score })
    }
  } catch (error) {
    busy = false
    parent?.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'The wake word detector failed' })
  }
})
