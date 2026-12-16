import { describe, expect, it } from 'vitest'
import type { WakeEvent } from '../../shared/wake'
import { createWakeDetector, type WakeChild, type WorkerMessage } from './wake'

class FakeChild implements WakeChild {
  posted: unknown[] = []
  killed = false
  private listeners: { message: ((data: WorkerMessage) => void)[]; exit: ((code: number) => void)[] } = { message: [], exit: [] }
  postMessage(message: unknown) { this.posted.push(message) }
  on(event: 'message' | 'exit', listener: never) { this.listeners[event].push(listener); return this }
  kill() { this.killed = true; return true }
  say(data: WorkerMessage) { for (const listener of this.listeners.message) listener(data) }
  exit() { for (const listener of this.listeners.exit) listener(1) }
}

function setup() {
  const children: FakeChild[] = []
  const events: WakeEvent[] = []
  const throttle: boolean[] = []
  let clock = 10_000
  const detector = createWakeDetector({
    fork: () => { const child = new FakeChild(); children.push(child); return child },
    modelDirectory: 'C:/models',
    emit: (event) => events.push(event),
    throttle: (enabled) => throttle.push(enabled),
    now: () => clock,
  })
  return { detector, children, events, throttle, tick: (ms: number) => { clock += ms } }
}

const frame = () => new ArrayBuffer(2560)

describe('Oye Rinari in main', () => {
  it('loads the models, then passes one block at a time and says when it heard the phrase', () => {
    const { detector, children, events, throttle } = setup()
    detector.start(0.995)
    const child = children[0]
    expect(child.posted[0]).toEqual({ type: 'init', threshold: 0.995, directory: 'C:/models' })
    expect(throttle).toEqual([false])
    detector.frame(frame())
    expect(child.posted).toHaveLength(1) // not ready yet
    child.say({ type: 'ready' })
    expect(events).toEqual([{ type: 'ready' }])
    // The microphone gives two blocks at once: the second waits its turn, in order.
    detector.frame(frame())
    detector.frame(frame())
    expect(child.posted).toHaveLength(2)
    child.say({ type: 'frame', wake: false, score: 0.1 })
    expect(child.posted).toHaveLength(3)
    expect(child.posted[2]).toMatchObject({ type: 'frame', reset: false })
    child.say({ type: 'frame', wake: true, score: 0.999 })
    expect(events.at(-1)).toEqual({ type: 'wake', score: 0.999 })
  })

  it('only a detector that falls far behind drops audio, and then starts clean', () => {
    const { detector, children } = setup()
    detector.start(0.9)
    const child = children[0]
    child.say({ type: 'ready' })
    detector.frame(frame()) // in flight
    for (let i = 0; i < 9; i++) detector.frame(frame()) // one more than the queue holds
    child.say({ type: 'frame', wake: false, score: 0 })
    expect(child.posted).toHaveLength(2) // the queue was dropped: nothing waiting
    detector.frame(frame())
    expect(child.posted[2]).toMatchObject({ type: 'frame', reset: true })
  })

  it('does not call twice for one phrase, and refuses blocks of the wrong size or a bad threshold', () => {
    const { detector, children, events, tick } = setup()
    expect(() => detector.start(0.2)).toThrow()
    expect(() => detector.start(Number.NaN)).toThrow()
    detector.start(0.99)
    const child = children[0]
    child.say({ type: 'ready' })
    detector.frame(new ArrayBuffer(100))
    expect(child.posted).toHaveLength(1)
    child.say({ type: 'frame', wake: true, score: 0.999 })
    tick(500)
    child.say({ type: 'frame', wake: true, score: 0.999 })
    expect(events.filter((event) => event.type === 'wake')).toHaveLength(1)
    tick(2000)
    child.say({ type: 'frame', wake: true, score: 0.998 })
    expect(events.filter((event) => event.type === 'wake')).toHaveLength(2)
  })

  it('a reloaded window starts it again from scratch; stopping kills the process', () => {
    const { detector, children, throttle } = setup()
    detector.start(0.995)
    detector.start(0.99)
    expect(children[0].killed).toBe(true)
    expect(children[1].posted[0]).toMatchObject({ threshold: 0.99 })
    detector.stop()
    expect(children[1].killed).toBe(true)
    expect(detector.running()).toBe(false)
    expect(throttle.at(-1)).toBe(true)
  })

  it('a detector that dies or fails says so and stops listening', () => {
    const { detector, children, events } = setup()
    detector.start(0.995)
    children[0].exit()
    expect(events.at(-1)).toMatchObject({ type: 'error' })
    expect(detector.running()).toBe(false)
    detector.start(0.995)
    children[1].say({ type: 'error', message: 'Wake model integrity check failed' })
    expect(events.at(-1)).toEqual({ type: 'error', message: 'Wake model integrity check failed' })
    expect(children[1].killed).toBe(true)
  })

  it('stops while the screen is locked and does not start again until the owner is back', () => {
    const { detector, children, events } = setup()
    detector.start(0.995)
    detector.pause()
    expect(children[0].killed).toBe(true)
    expect(events.at(-1)).toEqual({ type: 'paused' })
    detector.start(0.995)
    expect(children).toHaveLength(1)
    detector.resume()
    expect(events.at(-1)).toEqual({ type: 'resumed' })
    detector.start(0.995)
    expect(children).toHaveLength(2)
  })
})
