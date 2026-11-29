import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { studyApi } from '../services/api'
import { nextStepAfter } from '../pages/study/constants'

// Steps the participant moves through. `step` is the source of truth for routing.
// EJ: landing → consent → game → demographics → debrief → done
// PD: landing → consent → demographics → game → debrief → done (see stepOrderFor)
const initialState = {
  step: 'landing',
  participant_code: null,
  study_slug: null,
  study_title: null,
  experiment: null,
  condition: null,
  loading: false,
  error: null,
  // /finish lifecycle: 'idle' before the user clicks Finish, 'pending' while
  // the request is in flight, 'success' once the backend has stamped
  // completed_at, 'error' if the request failed. The Debrief page reads these
  // to disable the button while pending and to surface a retry on failure.
  finishStatus: 'idle',
  finishError: null,
  completedAt: null,
  // Recruitment platform name ('prolific' | 'qualtrics' | null). The platform
  // ID itself is never persisted client-side; the server stores it separately.
  platform: null,
  // Held in memory only between Landing and the consent click, then sent to
  // /start. Neither is persisted (see partialize).
  pendingPlatform: null,
  consentTicket: null,
  // From /finish: { platform, code, redirect_url } when the session came from
  // a platform and the study has a completion code; else null.
  completion: null,
  // PD: { base_cents, bonus_cents, total_cents } from /payment-summary.
  payment: null,
}

export const useStudyStore = create(
  persist(
    (set, get) => ({
      ...initialState,

      setStep: (step) => set({ step }),

      // Landing "Begin Study": nothing is saved server-side yet.
      start: async (slug = null, platformInfo = null) => {
        set({ loading: true, error: null })
        try {
          const { data } = await studyApi.begin(slug)
          set({
            study_slug: data.study_slug || null,
            study_title: data.study_title || null,
            consentTicket: data.consent_ticket,
            pendingPlatform: platformInfo,
            step: 'consent',
            loading: false,
          })
        } catch (err) {
          set({
            loading: false,
            error: err.response?.data?.error?.message || 'Failed to start study',
          })
        }
      },

      // "I agree" on the Consent screen. This is the first server write: the
      // backend assigns the condition, stamps consent_given_at, and stores the
      // platform ID in one transaction.
      submitConsent: async () => {
        const { study_slug, consentTicket, pendingPlatform } = get()
        if (!consentTicket) {
          set({ error: 'No active session. Please refresh and try again.' })
          return false
        }
        set({ loading: true, error: null })
        try {
          const { data } = await studyApi.start(study_slug, consentTicket, pendingPlatform)
          set({
            platform: data.platform || null,
            participant_code: data.participant_code,
            study_slug: data.study_slug || study_slug,
            study_title: data.study_title || get().study_title,
            experiment: data.experiment,
            condition: data.condition,
            consentTicket: null,
            pendingPlatform: null,
            step: nextStepAfter('consent', data.experiment),
            loading: false,
          })
          return true
        } catch (err) {
          set({
            loading: false,
            error: err.response?.data?.error?.message || 'Failed to record consent',
          })
          return false
        }
      },

      // Demographics submit (after the game for EJ, before it for PD). Does NOT include `consented: true` —
      // the backend will reject this call with 409 if consent_given_at is
      // still null (which it can't be on the real flow because the participant
      // already went through submitConsent).
      submitDemographics: async (demographics) => {
        const { participant_code, experiment } = get()
        if (!participant_code) {
          set({ error: 'No active session. Please refresh and try again.' })
          return false
        }
        set({ loading: true, error: null })
        try {
          await studyApi.consent(participant_code, { demographics })
          set({ step: nextStepAfter('demographics', experiment), loading: false })
          return true
        } catch (err) {
          set({
            loading: false,
            error: err.response?.data?.error?.message || 'Failed to record demographics',
          })
          return false
        }
      },

      markComplete: () => set({ step: nextStepAfter('game', get().experiment) }),

      // PD payment step: fetch the server-computed summary. Returns the
      // summary or null (error is surfaced in `error`).
      loadPaymentSummary: async () => {
        const { participant_code } = get()
        if (!participant_code) return null
        set({ loading: true, error: null })
        try {
          const { data } = await studyApi.paymentSummary(participant_code)
          set({ payment: data, loading: false })
          return data
        } catch (err) {
          set({
            loading: false,
            error: err.response?.data?.error?.message || 'Could not load your payment summary.',
          })
          return null
        }
      },

      // Leave the PD payment step for the debrief.
      continueFromPayment: () => set({ step: nextStepAfter('payment', get().experiment) }),

      // Final step — called from the Debrief page's Finish button. Posts to
      // /study/finish so the backend marks completed_at NOW (not on /save),
      // then advances UI to done.
      //
      // Previous behaviour swallowed errors and advanced regardless, which
      // hides genuine save failures from the participant (and from us — the
      // session looks finished client-side but completed_at is never set).
      // Now: on success, advance to 'done'. On error, keep the user on
      // debrief and surface finishError so the Debrief page can render a
      // "Try again" affordance.
      finish: async () => {
        const { participant_code } = get()
        if (!participant_code) {
          set({ step: 'done' })
          return
        }
        set({ finishStatus: 'pending', finishError: null })
        try {
          const res = await studyApi.finish(participant_code)
          set({
            finishStatus: 'success',
            completedAt: res?.data?.completed_at ?? null,
            completion: res?.data?.completion ?? null,
            payment: res?.data?.payment ?? get().payment,
            step: 'done',
          })
        } catch (err) {
          set({
            finishStatus: 'error',
            finishError:
              err?.response?.data?.error?.message ||
              err?.message ||
              'Could not save completion.',
          })
          // Intentionally do NOT advance step — leave participant on debrief
          // so they can hit "Try again" and we don't lose the completed_at
          // write to a silent network blip.
        }
      },

      reset: () => set({ ...initialState }),
    }),
    {
      name: 'uvrl-study-session',
      // localStorage instead of sessionStorage so a participant who closes the
      // tab and reopens the link later resumes where they left off. The persisted
      // payload is the participant_code (random, non-PII) + step + study slug —
      // safe to keep across sessions.
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        // Before consent there is no session to resume (and the ticket and
        // platform ID are memory-only), so a reload goes back to Landing,
        // which re-reads the platform ID from the study link.
        step: state.participant_code ? state.step : 'landing',
        participant_code: state.participant_code,
        study_slug: state.study_slug,
        study_title: state.study_title,
        experiment: state.experiment,
        condition: state.condition,
        // Persist finish lifecycle so a participant who closes the tab while
        // the error banner is visible still sees the retry affordance on
        // reopen. 'pending' is coerced to 'idle' — there is no in-flight
        // request after a tab close, so persisting 'pending' would leave a
        // stuck spinner with no way to recover.
        finishStatus: state.finishStatus === 'pending' ? 'idle' : state.finishStatus,
        finishError: state.finishError,
        completedAt: state.completedAt,
        platform: state.platform,
        payment: state.payment,
      }),
    }
  )
)
