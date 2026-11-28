'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { TargetLanguageText } from '@/components/TargetLanguageText'
import { replayLine } from '@/lib/tutor-tools'
import type { PictureLine } from '@/lib/conversation-ws'

const BUTTON =
  'border-fl-border text-fl-muted-1 hover:border-fl-border-2 hover:text-fl-fg inline-flex min-h-10 min-w-10 items-center justify-center border px-3 font-mono text-xs tracking-wide transition-colors disabled:opacity-40'

interface Props {
  lines: PictureLine[]
  /** Lines shown so far; later lines stay hidden until `Next` reveals them. */
  shown: number
  /** Index of the highlighted line, or -1 when none is current. */
  current: number
  studyPlanId: number
  nativeRate: number
  languageCode?: string | null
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
  children,
}: Props) {
  const t = useTranslations('conversation')
  const [failed, setFailed] = useState(false)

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
          </div>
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
