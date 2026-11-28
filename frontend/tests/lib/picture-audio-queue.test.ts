import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createPictureAudioQueue,
  type PictureQueueState,
} from '@/lib/picture-audio-queue'

const played: { src: string; el: HTMLElement }[] = []
class FakeAudio extends HTMLElement {
  preservesPitch = false
  playbackRate = 1
  constructor(public src: string) {
    super()
  }
  pause() {}
  play() {
    played.push({ src: this.src, el: this })
    return Promise.resolve()
  }
}
customElements.define('fake-audio', FakeAudio)
const end = () =>
  (played[played.length - 1].el as unknown as { onended: () => void }).onended()
const clip = (tag: string) => new TextEncoder().encode(tag).buffer
let n = 0

beforeEach(() => {
  played.length = 0
  n = 0
  vi.stubGlobal('Audio', function (src: string) {
    return new FakeAudio(src)
  })
  URL.createObjectURL = vi.fn(() => 'blob:' + n++)
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => vi.unstubAllGlobals())

function setup() {
  const states: PictureQueueState[] = []
  const queue = createPictureAudioQueue({
    nativeRate: () => 1,
    onState: (s) => states.push(s),
  })
  return { queue, last: () => states[states.length - 1] }
}

describe('picture audio queue line gate', () => {
  it('holds after one line until next', () => {
    const { queue, last } = setup()
    queue.enqueue(clip('study0'), 'study', 0)
    queue.enqueue(clip('native0'), 'native', 0)
    queue.enqueue(clip('study1'), 'study', 1)
    end()
    expect(played).toHaveLength(2) // the meaning of line 0 follows its study clip
    end()
    expect(played).toHaveLength(2) // line 1 waits
    expect(last()).toMatchObject({ held: true, playing: false, started: 1 })
  })

  it('next plays exactly the next line', () => {
    const { queue, last } = setup()
    for (const l of [0, 1, 2]) queue.enqueue(clip('s' + l), 'study', l)
    end()
    expect(queue.next()).toBe(true)
    expect(played).toHaveLength(2)
    end()
    expect(played).toHaveLength(2) // line 2 still waits
    expect(last()).toMatchObject({ held: true, started: 2 })
    expect(queue.next()).toBe(true)
    expect(played).toHaveLength(3)
    end()
    expect(queue.next()).toBe(false)
  })

  it('a press cancels queued audio and the next turn starts a fresh line', () => {
    const { queue, last } = setup()
    queue.enqueue(clip('a'), 'study', 0)
    queue.enqueue(clip('b'), 'study', 1)
    queue.cancel()
    expect(last()).toMatchObject({ held: false, playing: false, started: 0 })
    expect(queue.next()).toBe(false)
    queue.enqueue(clip('c'), 'study', 0)
    expect(played).toHaveLength(2)
  })

  it('clips without a line number never hold', () => {
    const { queue } = setup()
    queue.enqueue(clip('a'), 'study')
    queue.enqueue(clip('b'), 'study')
    end()
    expect(played).toHaveLength(2)
  })
})

describe('picture audio queue insertAfter', () => {
  it('plays inserted lines right after their line and before later lines', () => {
    const { queue, last } = setup()
    for (const l of [0, 1]) queue.enqueue(clip('s' + l), 'study', l)
    end()
    queue.insertAfter(0, [[{ buffer: clip('r0'), voice: 'study' }]])
    expect(queue.next()).toBe(true)
    expect(played).toHaveLength(2)
    expect(last()).toMatchObject({ started: 2 }) // the inserted line is line 1
    end()
    expect(last()).toMatchObject({ held: true, started: 2 }) // old line 1 is now 2
    expect(queue.next()).toBe(true)
    expect(played).toHaveLength(3)
    end()
    expect(last()).toMatchObject({ held: false, started: 3 })
  })
})
