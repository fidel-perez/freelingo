'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { TargetLanguageText } from '@/components/TargetLanguageText'
import {
  replayLine,
  sendFeedback,
  type FeedbackAction,
} from '@/lib/tutor-tools'
import type { PictureLine } from '@/lib/conversation-ws'

const BUTTON =
  'border-fl-border text-fl-muted-1 hover:border-fl-border-2 hover:text-fl-fg inline-flex min-h-10 min-w-10 items-center justify-center border px-3 font-mono text-xs tracking-wide transition-colors disabled:opacity-40'

const SLOW_RATE = 0.75

const FEEDBACK: {
  action: FeedbackAction
  testId: string
  label: string
}[] = [
  {
    action: 'dont_understand',
    testId: 'feedback-dont-understand',
    label: 'feedbackDontUnderstand',
  },
  {
    action: 'got_wrong',
    testId: 'feedback-got-wrong',
    label: 'feedbackGotWrong',
  },
  { action: 'got_it', testId: 'feedback-got-it', label: 'feedbackGotIt' },
]

const CONFIRM_KEY: Record<string, string> = {
  logged: 'feedbackLogged',
  graded: 'feedbackGraded',
  duplicate: 'feedbackDuplicate',
  no_card: 'feedbackNoCard',
  error: 'feedbackError',
}

interface Props {
  lines: PictureLine[]
  /** Lines shown so far; later lines stay hidden until `Next` reveals them. */
  shown: number
  /** Index of the highlighted line, or -1 when none is current. */
  current: number
  studyPlanId: number
  nativeRate: number
  languageCode?: string | null
  /** The scene these lines belong to; a press is scoped to it. */
  sceneId?: number
  /** Receives each press, so the live conversation hears it. */
  onPress?: (action: FeedbackAction, line: PictureLine) => void
  /** Receives the tutor's reaction lines and the index of the pressed line. */
  onReaction?: (texts: string[], lineIndex: number) => void
  /** Rendered under the current line. */
  children?: React.ReactNode
}

/** One tutor reply as separate lines: the study sentence, its meaning and a replay button each. */
export default function PictureLines({
  lines,
  shown,
  current,
  studyPlanId,
  nativeRate,
  languageCode,
  sceneId,
  onPress,
  onReaction,
  children,
}: Props) {
  const t = useTranslations('conversation')
  const tPicture = useTranslations('pictureTalk')
  const [failed, setFailed] = useState(false)
  // Confirmation per line; a repeat press sets a new object, so it shows again.
  const [confirm, setConfirm] = useState<
    Record<number, { status: string; n: number }>
  >({})

  async function feedback(
    line: PictureLine,
    i: number,
    action: FeedbackAction
  ) {
    if (action === 'dont_understand') {
      try {
        await replayLine(
          line.study,
          line.native,
          studyPlanId,
          nativeRate,
          SLOW_RATE
        )
      } catch {
        setFailed(true)
      }
    }
    onPress?.(action, line)
    try {
      const result = await sendFeedback(
        studyPlanId,
        action,
        line.study,
        line.native || line.study,
        sceneId
      )
      setConfirm((prev) => ({
        ...prev,
        [i]: { status: result.status, n: (prev[i]?.n ?? 0) + 1 },
      }))
      if (result.reaction.length > 0) onReaction?.(result.reaction, i)
    } catch {
      setConfirm((prev) => ({
        ...prev,
        [i]: { status: 'error', n: (prev[i]?.n ?? 0) + 1 },
      }))
    }
  }

  async function replay(line: PictureLine) {
    setFailed(false)
    try {
      await replayLine(line.study, line.native, studyPlanId, nativeRate)
    } catch {
      setFailed(true)
    }
  }

  return (
    <div className="flex flex-col gap-2" data-testid="picture-lines">
      {lines.slice(0, shown).map((line, i) => (
        <div key={i} className="flex flex-col gap-1">
          <div
            data-current-line={i === current ? 'true' : undefined}
            className={`max-w-[70ch] border px-4 py-3 ${
              i === current
                ? 'border-fl-accent bg-fl-surface-2 text-fl-fg'
                : 'border-fl-border bg-fl-surface text-fl-muted-1'
            }`}
          >
            <TargetLanguageText as="div" languageCode={languageCode}>
              {line.study}
            </TargetLanguageText>
            {line.native && (
              <p className="text-fl-muted-1 mt-1 text-sm">{line.native}</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={BUTTON}
              onClick={() => void replay(line)}
            >
              {t('replay')}
            </button>
            {FEEDBACK.map(({ action, testId, label }) => (
              <button
                key={action}
                type="button"
                data-testid={testId}
                className={BUTTON}
                onClick={() => void feedback(line, i, action)}
              >
                {tPicture(label)}
              </button>
            ))}
          </div>
          {confirm[i] && (
            <p
              role="status"
              data-testid="feedback-confirmation"
              data-feedback-status={confirm[i].status}
              className={`text-xs ${confirm[i].status === 'error' ? 'text-fl-error' : 'text-fl-muted-1'}`}
            >
              {tPicture(CONFIRM_KEY[confirm[i].status] ?? 'feedbackLogged')}
            </p>
          )}
          {i === current && children}
        </div>
      ))}
      {failed && (
        <p role="alert" className="text-fl-error text-xs">
          {t('replayError')}
        </p>
      )}
    </div>
  )
}
