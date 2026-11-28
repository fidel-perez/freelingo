import { apiFetch } from '@/lib/api'
import { resolveConfiguredTtsVoice } from '@/lib/tts-voice'

async function postLine<T>(
  path: string,
  text: string,
  studyPlanId: number
): Promise<T> {
  const res = await apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, study_plan_id: studyPlanId }),
  })
  if (!res.ok) throw new Error(`Tutor request failed: ${res.status}`)
  return (await res.json()) as T
}

/** The line in the learner's native language (POST /api/tutor/translate). */
export async function translateLine(
  text: string,
  studyPlanId: number
): Promise<string> {
  const data = await postLine<{ translation: string }>(
    '/api/tutor/translate',
    text,
    studyPlanId
  )
  return data.translation
}

/** Log the line in the mistake log; true when a flashcard was made or restarted. */
export async function flagMistake(
  text: string,
  studyPlanId: number
): Promise<boolean> {
  const data = await postLine<{ logged: boolean }>(
    '/api/tutor/flag-mistake',
    text,
    studyPlanId
  )
  return data.logged
}

let current: { audio: HTMLAudioElement; url: string } | null = null
let replayId = 0

function stopCurrent() {
  if (!current) return
  current.audio.pause()
  URL.revokeObjectURL(current.url)
  current = null
}

export async function studyClip(
  text: string,
  studyPlanId: number
): Promise<Blob> {
  const voice = await resolveConfiguredTtsVoice(new AbortController().signal)
  const res = await apiFetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, voice, study_plan_id: studyPlanId }),
  })
  if (!res.ok) throw new Error(`TTS error ${res.status}`)
  return res.blob()
}

/** The meaning in the plan owner's native voice (POST /api/tutor/speak-native). */
export async function nativeClip(
  text: string,
  studyPlanId: number
): Promise<Blob> {
  const res = await apiFetch('/api/tutor/speak-native', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, study_plan_id: studyPlanId }),
  })
  if (!res.ok) throw new Error(`Native TTS error ${res.status}`)
  return res.blob()
}

/** Play a clip; resolves when it ends, or when a newer clip stops it. */
async function playClip(blob: Blob, rate = 1): Promise<void> {
  const url = URL.createObjectURL(blob)
  const audio = new Audio(url)
  audio.preservesPitch = true
  audio.playbackRate = rate
  stopCurrent()
  current = { audio, url }
  const done = new Promise<void>((resolve) => {
    audio.onended =
      audio.onerror =
      audio.onpause =
        () => {
          if (current?.audio === audio) stopCurrent()
          resolve()
        }
  })
  await audio.play()
  await done
}

/** Speak one study sentence through POST /api/tts; a new replay stops the previous one. */
export async function speakLine(
  text: string,
  studyPlanId: number
): Promise<void> {
  stopCurrent()
  const blob = await studyClip(text, studyPlanId)
  // The clip ends on its own; the caller only waits for it to start.
  void playClip(blob)
}

/**
 * Replay a tutor line: the study sentence in the study voice, then its meaning
 * in the native voice. Only the study sentence goes to /api/tts.
 */
export async function replayLine(
  study: string,
  native: string | null,
  studyPlanId: number,
  nativeRate = 1,
  studyRate = 1
): Promise<void> {
  const mine = ++replayId
  stopCurrent()
  const [first, second] = await Promise.all([
    studyClip(study, studyPlanId),
    native ? nativeClip(native, studyPlanId) : Promise.resolve(null),
  ])
  if (mine !== replayId) return
  await playClip(first, studyRate)
  if (second && mine === replayId) await playClip(second, nativeRate)
}

export type FeedbackAction = 'dont_understand' | 'got_wrong' | 'got_it'
export type FeedbackStatus = 'logged' | 'graded' | 'duplicate' | 'no_card'

/** A press on a tutor line's feedback button (POST /api/tutor/feedback). */
export async function sendFeedback(
  planId: number,
  action: FeedbackAction,
  studyLine: string,
  meaning: string,
  sceneId = 0
): Promise<{ status: FeedbackStatus; reaction: string[] }> {
  const res = await apiFetch('/api/tutor/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      plan_id: planId,
      action,
      study_line: studyLine,
      meaning,
      scene_id: sceneId,
    }),
  })
  if (!res.ok) throw new Error(`Tutor feedback failed: ${res.status}`)
  const data = (await res.json()) as {
    status: FeedbackStatus
    reaction?: string[]
  }
  return { status: data.status, reaction: data.reaction ?? [] }
}
