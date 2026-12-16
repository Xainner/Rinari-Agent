import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { InferenceSession, Tensor } from 'onnxruntime-node'

export const MODEL_HASHES: Record<string, string> = {
  'oye_rinari_v2.onnx': 'bf57e351bc82f606c16238206b4a2f65918ed7ae54272820cc0942d745877647',
  'melspectrogram.onnx': 'ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f',
  'embedding_model.onnx': '70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f',
}

/** openWakeWord AudioFeatures streaming path, fixed to 1,280-sample frames.
 * Input retains PCM16 amplitude. Mel transform x/10+2, 76x32 window, 96 features.
 * Warm-up suppresses classification until all sixteen embeddings are observed.
 */
export class WakePipeline {
  private raw = new Float32Array(0)
  private mel = new Float32Array(76 * 32).fill(1)
  private features: Float32Array[] = []
  private constructor(private melspec: InferenceSession, private embedding: InferenceSession, private classifier: InferenceSession) {}

  static async load(directory: string): Promise<WakePipeline> {
    const sessions: InferenceSession[] = []
    try {
      for (const name of ['melspectrogram.onnx', 'embedding_model.onnx', 'oye_rinari_v2.onnx']) {
        const path = join(directory, name)
        const bytes = await readFile(path)
        if (createHash('sha256').update(bytes).digest('hex') !== MODEL_HASHES[name]) throw new Error('Wake model integrity check failed')
        sessions.push(await InferenceSession.create(bytes, { executionProviders: ['cpu'], intraOpNumThreads: 1, interOpNumThreads: 1 }))
      }
      return new WakePipeline(sessions[0], sessions[1], sessions[2])
    } catch (error) { for (const session of sessions) await session.release(); throw error }
  }

  reset() { this.raw = new Float32Array(0); this.mel = new Float32Array(76 * 32).fill(1); this.features = [] }

  async process(pcm: Int16Array): Promise<{ score: number; embedding: Float32Array }> {
    if (pcm.length !== 1280) throw new Error('Wake input must contain exactly 1280 PCM16 samples')
    const audio = new Float32Array(this.raw.length + pcm.length)
    audio.set(this.raw); audio.set(pcm, this.raw.length)
    this.raw = audio.slice(-480)
    const melResult = await this.melspec.run({ [this.melspec.inputNames[0]]: new Tensor('float32', audio, [1, audio.length]) })
    const values = melResult[this.melspec.outputNames[0]].data as Float32Array
    const combined = new Float32Array(this.mel.length + values.length)
    combined.set(this.mel)
    for (let i = 0; i < values.length; i++) combined[this.mel.length + i] = values[i] / 10 + 2
    this.mel = combined.slice(-76 * 32)
    const result = await this.embedding.run({ [this.embedding.inputNames[0]]: new Tensor('float32', this.mel, [1, 76, 32, 1]) })
    const embedding = new Float32Array(result[this.embedding.outputNames[0]].data as Float32Array)
    if (embedding.length !== 96) throw new Error('Unexpected wake embedding shape')
    this.features.push(embedding)
    if (this.features.length > 16) this.features.shift()
    if (this.features.length < 16) return { score: 0, embedding }
    const stacked = new Float32Array(16 * 96)
    this.features.forEach((frame, i) => stacked.set(frame, i * 96))
    const prediction = await this.classifier.run({ [this.classifier.inputNames[0]]: new Tensor('float32', stacked, [1, 16, 96]) })
    return { score: Number(prediction[this.classifier.outputNames[0]].data[0]), embedding }
  }

  async close() { await Promise.all([this.melspec.release(), this.embedding.release(), this.classifier.release()]) }
}
