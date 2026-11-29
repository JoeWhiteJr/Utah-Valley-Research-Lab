// Consent screen. The text itself lives in consentText.jsx, transcribed from
// the fall 2026 IRB drafts (one version per study, chosen by study slug).

import { useEffect, useRef, useState } from 'react'
import { useStudyStore } from '../../store/studyStore'
import Button from '../../components/Button'
import ConfirmDialog from '../../components/ConfirmDialog'
import { MIN_CONSENT_TIME_MS, consentExperimentFor } from './constants'
import { CONSENT_HEADER, ConsentText, ConsentFooterNote, consentCheckboxLabel, consentTitleFor } from './consentText'

const HONEYPOT_OOPS = 'Something went wrong. Please refresh this page and try again.'

export default function StudyConsent() {
  const { submitConsent, loading, error, study_slug } = useStudyStore()
  const experiment = consentExperimentFor(study_slug)
  const { title } = consentTitleFor(experiment)
  const [agreed, setAgreed] = useState(false)
  const [honeypot, setHoneypot] = useState('')
  const [localError, setLocalError] = useState(null)
  const [declineDialogOpen, setDeclineDialogOpen] = useState(false)
  const arrivedAt = useRef(Date.now())

  useEffect(() => {
    arrivedAt.current = Date.now()
  }, [])

  const handleAgree = () => {
    if (honeypot) {
      // Surface a friendly error instead of silently dropping the click — a real
      // participant whose autofill tripped the trap shouldn't be left stranded
      // wondering why "I agree" did nothing.
      console.warn('study: honeypot filled, blocking consent submission')
      setLocalError(HONEYPOT_OOPS)
      return
    }
    const elapsed = Date.now() - arrivedAt.current
    if (elapsed < MIN_CONSENT_TIME_MS) {
      console.warn(`study: consent submitted in ${elapsed}ms (< ${MIN_CONSENT_TIME_MS}ms minimum), blocking`)
      setLocalError('Please take a moment to read the consent text before agreeing.')
      return
    }
    setLocalError(null)
    submitConsent()
  }

  return (
    <div className="flex items-center justify-center min-h-screen p-4">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-5 sm:p-8 max-w-2xl w-full">
        <p className="text-xs uppercase tracking-wide text-text-secondary dark:text-gray-500 mb-2">
          {CONSENT_HEADER}
        </p>
        <h1 className="font-display font-bold text-2xl text-text-primary dark:text-gray-100 mb-1">
          Informed Consent
        </h1>
        <p className="font-semibold text-text-primary dark:text-gray-200">{title}</p>
        <div className="max-w-none mt-6 mb-6 space-y-4 text-sm text-text-secondary dark:text-gray-300">
          <ConsentText experiment={experiment} />
        </div>
        {(error || localError) && (
          <div
            className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg text-red-700 dark:text-red-400 text-sm"
            role="alert"
            aria-live="polite"
          >
            {localError || error}
          </div>
        )}
        {/* Honeypot — humans don't see or focus this. Bots typically fill all
            inputs. The wrapping div is aria-hidden + inert so assistive tech
            doesn't expose this input via the forms rotor. */}
        <div
          aria-hidden="true"
          // @ts-ignore: inert is a valid HTML attribute; older React types miss it.
          inert=""
          style={{ position: 'absolute', left: '-9999px', width: '1px', height: '1px', overflow: 'hidden' }}
        >
          <label htmlFor="study-consent-hp">Company URL (leave blank)</label>
          <input
            id="study-consent-hp"
            type="text"
            name="company_url"
            tabIndex={-1}
            autoComplete="off"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
          />
        </div>
        <label className="flex items-start gap-3 mb-6 cursor-pointer">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-1 h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-primary-600 focus:ring-primary-300"
          />
          <span className="text-sm text-text-primary dark:text-gray-200">
            {consentCheckboxLabel(experiment)}
          </span>
        </label>
        <div className="flex gap-3">
          <Button
            variant="outline"
            onClick={() => setDeclineDialogOpen(true)}
          >
            Decline
          </Button>
          <Button
            onClick={handleAgree}
            disabled={!agreed}
            loading={loading}
            className="flex-1"
          >
            I agree, start the task
          </Button>
        </div>
        <ConsentFooterNote experiment={experiment} />
        <ConfirmDialog
          isOpen={declineDialogOpen}
          onClose={() => setDeclineDialogOpen(false)}
          onConfirm={() => { window.location.href = '/' }}
          title="Decline to participate?"
          message="If you decline, your session ends and no data is saved."
          confirmLabel="Decline"
          cancelLabel="Go back"
          variant="danger"
        />
      </div>
    </div>
  )
}
