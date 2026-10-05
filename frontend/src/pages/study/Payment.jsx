// PD payment summary (UVRL-T010), shown after the final game and before the
// debrief. The PD consent promises: "You will see your base, bonus, and total
// on the screen at the end of the game." All three amounts come from the
// server (/study/payment-summary), which computes the bonus from the saved
// rounds with the same function used for the Prolific bonus export.

import { useEffect } from 'react'
import { useStudyStore } from '../../store/studyStore'
import Button from '../../components/Button'

export function formatCents(cents) {
  return `$${(Number(cents) / 100).toFixed(2)}`
}

export default function StudyPayment() {
  const { payment, loading, error, loadPaymentSummary, continueFromPayment } = useStudyStore()

  useEffect(() => {
    if (!payment) loadPaymentSummary()
  }, [payment, loadPaymentSummary])

  return (
    <div className="flex items-center justify-center min-h-screen p-4">
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-lg p-5 sm:p-8 max-w-md w-full">
        <h1 className="font-display font-bold text-2xl text-text-primary dark:text-gray-100 mb-4">
          Your payment
        </h1>

        {payment && (
          <dl className="mb-4 divide-y divide-gray-200 dark:divide-gray-700 text-text-primary dark:text-gray-100">
            <div className="flex justify-between py-2">
              <dt>Base payment</dt>
              <dd className="font-semibold">{formatCents(payment.base_cents)}</dd>
            </div>
            <div className="flex justify-between py-2">
              <dt>Bonus</dt>
              <dd className="font-semibold">{formatCents(payment.bonus_cents)}</dd>
            </div>
            <div className="flex justify-between py-2 text-lg">
              <dt className="font-semibold">Total</dt>
              <dd className="font-bold">{formatCents(payment.total_cents)}</dd>
            </div>
          </dl>
        )}

        {!payment && loading && (
          <p className="mb-4 text-sm text-text-secondary dark:text-gray-400">Calculating your payment...</p>
        )}

        {error && !payment && (
          <div
            role="alert"
            className="mb-4 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg text-red-700 dark:text-red-400 text-sm"
          >
            <p className="mb-2">{error}</p>
            <Button size="sm" variant="secondary" onClick={loadPaymentSummary}>Try again</Button>
          </div>
        )}

        <p className="mb-6 text-sm text-text-secondary dark:text-gray-300">
          The bonus is paid through the platform&apos;s bonus feature within 7 days of completion.
          Please continue to the debriefing page to complete the study.
        </p>

        <Button onClick={continueFromPayment} className="w-full" size="lg" disabled={!payment}>
          Continue
        </Button>
      </div>
    </div>
  )
}
