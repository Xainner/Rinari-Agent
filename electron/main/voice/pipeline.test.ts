import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import golden from './fixtures/reference.json'
import { WakePipeline } from './pipeline'

describe('numerical parity with the reference openWakeWord run', () => {
  it('matches all embeddings and classifier scores after observed-frame warmup', async () => {
    const pipeline = await WakePipeline.load(resolve('resources/voice'))
    let seed = 1
    const elapsed: number[] = []
    try {
      for (const reference of golden.frames) {
        const pcm = new Int16Array(1280)
        for (let i = 0; i < pcm.length; i++) {
          seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
          pcm[i] = (seed >>> 16) - 32768
        }
        const started = performance.now()
        const prediction = await pipeline.process(pcm)
        elapsed.push(performance.now() - started)
        expect(prediction.embedding.length).toBe(96)
        for (let i = 0; i < 96; i++) expect(Math.abs(prediction.embedding[i] - reference.embedding[i])).toBeLessThan(.0002)
        expect(Math.abs(prediction.score - reference.score)).toBeLessThan(.00002)
      }
      expect(elapsed.slice(2).sort((a, b) => a - b)[Math.floor(elapsed.length * .9)]).toBeLessThan(80)
      pipeline.reset()
      expect((await pipeline.process(new Int16Array(1280))).score).toBe(0)
    } finally { await pipeline.close() }
  }, 20000)
})
