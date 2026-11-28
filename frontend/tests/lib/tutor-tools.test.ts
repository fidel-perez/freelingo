import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
}))

vi.mock('@/lib/api', () => ({ apiFetch: mocks.apiFetch }))
vi.mock('@/lib/tts-voice', () => ({
  resolveConfiguredTtsVoice: vi.fn().mockResolvedValue('female'),
}))

import {
  flagMistake,
  replayLine,
  sendFeedback,
  speakLine,
  translateLine,
} from '@/lib/tutor-tools'

function ok(body: unknown) {
  return { ok: true, json: async () => body }
}

beforeEach(() => {
  mocks.apiFetch.mockReset()
  mocks.play.mockReset().mockResolvedValue(undefined)
  mocks.pause.mockReset()
  vi.stubGlobal(
    'Audio',
    class {
      onended: (() => void) | null = null
      play = mocks.play
      pause = mocks.pause
    }
  )
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => vi.unstubAllGlobals())

describe('tutor-tools', () => {
  it('posts the line and plan to the translate endpoint', async () => {
    mocks.apiFetch.mockResolvedValue(ok({ translation: 'Hola' }))

    await expect(translateLine('Salut', 7)).resolves.toBe('Hola')

    const [path, init] = mocks.apiFetch.mock.calls[0]
    expect(path).toBe('/api/tutor/translate')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ text: 'Salut', study_plan_id: 7 })
  })

  it('rejects when the translate request fails', async () => {
    mocks.apiFetch.mockResolvedValue({ ok: false, status: 503 })
    await expect(translateLine('Salut', 7)).rejects.toThrow('503')
  })

  it('posts the line to the flag-mistake endpoint and returns whether it was logged', async () => {
    mocks.apiFetch.mockResolvedValue(ok({ logged: false, corrected: '' }))

    await expect(flagMistake('Je suis allé', 7)).resolves.toBe(false)

    expect(mocks.apiFetch.mock.calls[0][0]).toBe('/api/tutor/flag-mistake')
  })

  it('speaks a line through /api/tts and stops the previous replay', async () => {
    mocks.apiFetch.mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['a']),
    })

    await speakLine('Salut', 7)
    await speakLine('Bonjour', 7)

    const [path, init] = mocks.apiFetch.mock.calls[0]
    expect(path).toBe('/api/tts')
    expect(JSON.parse(init.body)).toEqual({
      text: 'Salut',
      voice: 'female',
      study_plan_id: 7,
    })
    expect(mocks.play).toHaveBeenCalledTimes(2)
    expect(mocks.pause).toHaveBeenCalledTimes(1)
  })

  it('replays the study sentence, then the meaning from the native voice', async () => {
    vi.stubGlobal(
      'Audio',
      class {
        onended: (() => void) | null = null
        pause = mocks.pause
        play = async () => {
          queueMicrotask(() => this.onended?.())
        }
      }
    )
    const heard: string[] = []
    URL.createObjectURL = vi.fn((b: Blob) => {
      heard.push((b as Blob & { tag?: string }).tag ?? '')
      return 'blob:x'
    })
    mocks.apiFetch.mockImplementation(async (path: string) => {
      const blob = new Blob(['x']) as Blob & { tag?: string }
      blob.tag = path
      return { ok: true, blob: async () => blob }
    })

    await replayLine('Le chat dort.', 'El gato duerme.', 7)

    expect(heard).toEqual(['/api/tts', '/api/tutor/speak-native'])
    const tts = mocks.apiFetch.mock.calls.find((c) => c[0] === '/api/tts')!
    expect(JSON.parse(tts[1].body).text).toBe('Le chat dort.')
  })

  it('rejects when the TTS request fails', async () => {
    mocks.apiFetch.mockResolvedValue({ ok: false, status: 500 })
    await expect(speakLine('Salut', 7)).rejects.toThrow('500')
  })

  it('plays the study clip at the given rate in a replay', async () => {
    const rates: number[] = []
    vi.stubGlobal(
      'Audio',
      class {
        onended: (() => void) | null = null
        playbackRate = 1
        pause = mocks.pause
        play = async () => {
          rates.push(this.playbackRate)
          queueMicrotask(() => this.onended?.())
        }
      }
    )
    mocks.apiFetch.mockResolvedValue({
      ok: true,
      blob: async () => new Blob(['x']),
    })
    await replayLine('Le chat dort.', 'El gato duerme.', 7, 1.5, 0.75)
    expect(rates).toEqual([0.75, 1.5])
  })

  it('posts a feedback press and returns the status and reaction', async () => {
    mocks.apiFetch.mockResolvedValue(
      ok({ status: 'graded', reaction: ['Plus simple.'] })
    )
    await expect(
      sendFeedback(7, 'got_it', 'Salut', 'Hola', 3)
    ).resolves.toEqual({
      status: 'graded',
      reaction: ['Plus simple.'],
    })
    expect(mocks.apiFetch).toHaveBeenCalledWith(
      '/api/tutor/feedback',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          plan_id: 7,
          action: 'got_it',
          study_line: 'Salut',
          meaning: 'Hola',
          scene_id: 3,
        }),
      })
    )
  })

  it('rejects when the feedback request fails', async () => {
    mocks.apiFetch.mockResolvedValue({ ok: false, status: 404 })
    await expect(sendFeedback(7, 'got_it', 'a', 'b')).rejects.toThrow('404')
  })
})
