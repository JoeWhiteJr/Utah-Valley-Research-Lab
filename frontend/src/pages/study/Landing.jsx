import { useSearchParams } from 'react-router-dom'
import { useStudyStore } from '../../store/studyStore'
import Button from '../../components/Button'
import { readPlatformParams } from './platformParams'

// Per-study landing details, keyed by the ?slug= the participant arrived with.
// Time and eligibility are verbatim from each study's IRB consent draft. PD
// wording must not reveal that Chris is a scripted partner (declared
// deception, disclosed in the debrief). No slug falls back to the EJ study
// (backend default).
const LANDING_DETAILS = {
  'prisoners-dilemma': {
    time: '10 to 25 minutes',
    eligibility: 'US adults 18 or older who are approved Prolific (or Qualtrics panel) members in good standing and take part on a laptop or desktop computer (not a phone or tablet).',
  },
  default: {
    time: '10 to 15 minutes',
    eligibility: 'Adults 18 or older living in the United States who are approved Prolific members in good standing (or Qualtrics panel members in good standing, if Qualtrics Panels is used) and who take part on a laptop or desktop computer (phones and tablets cannot be used).',
  },
}

export default function StudyLanding() {
  const { start, loading, error } = useStudyStore()
  // /participate links over with ?slug=<study> so the explicit choice is honored.
  // No slug → backend picks the most recently created active study.
  const [searchParams] = useSearchParams()
  const requestedSlug = searchParams.get('slug') || null
  const details = LANDING_DETAILS[requestedSlug] || LANDING_DETAILS.default
  // Prolific / Qualtrics Panels ID from the study link; null for testers.
  const platformInfo = readPlatformParams(searchParams)

  return (
    <div className="flex items-center justify-center min-h-screen p-4">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-5 sm:p-8 max-w-2xl w-full">
        <h1 className="font-display font-bold text-3xl text-text-primary dark:text-gray-100 mb-3">
          Research Study
        </h1>
        <p className="text-text-secondary dark:text-gray-400 mb-4">
          Thank you for your interest in participating. This is a research study on decision-making and behavior.
        </p>
        <div className="bg-gray-50 dark:bg-gray-700/40 rounded-organic p-4 mb-6 space-y-2 text-sm text-text-secondary dark:text-gray-300">
          <p><strong>Estimated time:</strong> {details.time}</p>
          <p><strong>Eligibility:</strong> {details.eligibility}</p>
          <p><strong>Participation:</strong> Confidential. We do not collect your name or email address.</p>
          <p><strong>Device:</strong> A laptop or desktop computer is required; phones and tablets cannot be used.</p>
          <p><strong>Audio:</strong> Not required.</p>
        </div>
        {error && (
          <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg text-red-700 dark:text-red-400 text-sm">
            {error}
          </div>
        )}
        <Button onClick={() => start(requestedSlug, platformInfo)} loading={loading} size="lg" className="w-full">
          Begin Study
        </Button>
        <p className="mt-4 text-xs text-text-secondary dark:text-gray-500">
          Clicking &ldquo;Begin Study&rdquo; shows the consent form. Nothing is saved unless you agree. You can stop at any time by closing this tab.
        </p>
      </div>
    </div>
  )
}
