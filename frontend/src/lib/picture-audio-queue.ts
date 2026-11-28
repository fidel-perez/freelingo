import { capSilence } from '@/lib/cap-silence'
import type { PictureVoice } from '@/lib/picture-talk'

export interface PictureAudioQueue {
  /** `line` groups clips of one tutor line; the queue holds between groups until `next`. */
  enqueue: (buffer: ArrayBuffer, voice: PictureVoice, line?: number) => void
  /** Release a held line; true when a line was waiting. */
  /** Put new lines right after line `after`; later lines move down by one per group. */
  insertAfter: (
    after: number,
    groups: { buffer: ArrayBuffer; voice: PictureVoice }[][]
  ) => void
  next: () => boolean
  cancel: () => void
  dispose: () => void
}

function isWav(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false
  const view = new DataView(buffer)
  return view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57415645
}

// Only an `<audio>` element keeps pitch at a faster rate. The first native
// element stays in the page so a browser test reads it.
export interface PictureQueueState {
  /** Lines begun this turn. */
  started: number
  playing: boolean
  /** A later line waits for `next`. */
  held: boolean
}

export function createPictureAudioQueue({
  nativeRate,
  onIdle,
  onState,
}: {
  nativeRate: () => number
  onIdle?: () => void
  onState?: (state: PictureQueueState) => void
}): PictureAudioQueue {
  const pending: { buffer: ArrayBuffer; voice: PictureVoice; line?: number }[] =
    []
  let lastLine: number | null = null
  let started = 0
  let released = false
  let current: { audio: HTMLAudioElement; finish: () => void } | null = null
  let nativeShown: HTMLAudioElement | null = null
  let generation = 0

  function mark(audio: HTMLAudioElement, state: string) {
    if (audio === nativeShown) audio.setAttribute('data-native-audio', state)
  }

  const isHeld = () => {
    const head = pending[0]
    return (
      !!head &&
      !current &&
      !released &&
      lastLine !== null &&
      head.line !== undefined &&
      head.line !== lastLine
    )
  }
  const emit = () =>
    onState?.({ started, playing: current !== null, held: isHeld() })

  function playNext() {
    if (current) return
    if (isHeld()) {
      onIdle?.()
      emit()
      return
    }
    const item = pending.shift()
    if (!item) {
      onIdle?.()
      emit()
      return
    }
    released = false
    if (item.line !== undefined) {
      lastLine = item.line
      started = Math.max(started, item.line + 1)
    }
    const token = generation
    const native = item.voice === 'native'
    const bytes = native ? capSilence(item.buffer) : item.buffer
    const url = URL.createObjectURL(
      new Blob([bytes], { type: isWav(bytes) ? 'audio/wav' : 'audio/mpeg' })
    )
    const audio = new Audio(url)
    if (native) {
      audio.preservesPitch = true
      audio.playbackRate = nativeRate()
      if (!nativeShown) {
        nativeShown = audio
        audio.style.display = 'none'
        document.body.appendChild(audio)
        mark(audio, 'loading')
      }
    } else {
      audio.playbackRate = 1
    }
    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      audio.onended = audio.onerror = null
      URL.revokeObjectURL(url)
      current = null
      if (token === generation) playNext()
    }
    audio.onplaying = () => mark(audio, 'playing')
    audio.onended = () => {
      mark(audio, 'ended')
      finish()
    }
    audio.onerror = () => {
      mark(audio, 'failed')
      finish()
    }
    current = { audio, finish }
    emit()
    void audio.play().catch(() => {
      mark(audio, 'failed')
      finish()
    })
  }

  const queue: PictureAudioQueue = {
    enqueue(buffer, voice, line) {
      pending.push({ buffer, voice, line })
      playNext()
    },
    insertAfter(after, groups) {
      const n = groups.length
      for (const item of pending) {
        if (item.line !== undefined && item.line > after) item.line += n
      }
      if (lastLine !== null && lastLine > after) {
        lastLine += n
        started += n
      }
      const at = pending.findIndex(
        (item) => item.line !== undefined && item.line > after + n
      )
      pending.splice(
        at < 0 ? pending.length : at,
        0,
        ...groups.flatMap((group, k) =>
          group.map((clip) => ({ ...clip, line: after + 1 + k }))
        )
      )
      playNext()
      emit()
    },
    next() {
      if (!isHeld()) return false
      released = true
      playNext()
      return true
    },
    cancel() {
      generation += 1
      pending.length = 0
      lastLine = null
      started = 0
      released = false
      const playing = current
      if (!playing) {
        emit()
        return
      }
      playing.audio.pause()
      mark(playing.audio, 'cancelled')
      playing.finish()
      emit()
    },
    dispose() {
      queue.cancel()
      nativeShown?.remove()
      nativeShown = null
    },
  }
  return queue
}
