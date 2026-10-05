// Debrief screen. The text itself lives in debriefText.jsx, transcribed from
// the IRB drafts (PD debrief for iterated_pd, EJ debrief with the Task A/B/C
// section chosen by experiment for everything else). No results-email opt-in:
// the panel-only drafts removed it (Prolific rules).

import { useStudyStore } from '../../store/studyStore'
import Button from '../../components/Button'
import { DEBRIEF_HEADER, DebriefText, debriefTitleFor } from './debriefText'

export default function StudyDebrief() {
  const { experiment, condition, participant_code, finish, finishStatus, finishError } = useStudyStore()
  const { heading, subtitle, continueLabel } = debriefTitleFor(experiment)
  const isPending = finishStatus === 'pending'
  const isError = finishStatus === 'error'

  return (
    <div className="flex items-center justify-center min-h-screen p-4">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-5 sm:p-8 max-w-2xl w-full">
        <p className="text-xs uppercase tracking-wide text-text-secondary dark:text-gray-500 mb-2">
          {DEBRIEF_HEADER}
        </p>
        <h1 className="font-display font-bold text-2xl text-text-primary dark:text-gray-100 mb-1">
          {heading}
        </h1>
        <p className="font-semibold text-text-primary dark:text-gray-200 mb-6">{subtitle}</p>

        {/* Every section renders open (no collapsed <details>): the IRB
            reviews screenshots of this page, so all text must be visible. */}
        <div className="space-y-5 text-sm text-text-secondary dark:text-gray-300 mb-6">
          <DebriefText
            experiment={experiment}
            condition={condition}
            participantCode={participant_code}
          />
        </div>

        {isError && (
          <div
            role="alert"
            aria-live="polite"
            className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg text-red-700 dark:text-red-400 text-sm"
          >
            <p className="font-semibold mb-1">We couldn&apos;t save your completion.</p>
            <p className="mb-3">{finishError || 'Please try again.'}</p>
            <Button
              onClick={finish}
              size="sm"
              variant="secondary"
              disabled={isPending}
            >
              Try again
            </Button>
          </div>
        )}

        {/* TODO(Prolific redirect, separate ticket): the drafts say Continue
            returns the participant to Prolific with the completion code. That
            intake/redirect is not built yet, so Continue still goes to the
            on-site completion page (Done.jsx), which shows the code. */}
        <div className="flex gap-3">
          <Button
            onClick={finish}
            className="flex-1"
            size="lg"
            loading={isPending}
            disabled={isPending}
            aria-busy={isPending}
          >
            {isPending ? 'Saving...' : continueLabel}
          </Button>
        </div>
        {import.meta.env.DEV && (
          <p className="mt-4 text-xs text-text-secondary dark:text-gray-500">
            (dev) experiment={experiment} condition={condition}
          </p>
        )}
      </div>
    </div>
  )
}
