import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useStudyStore } from '../../store/studyStore'
import { studyApi } from '../../services/api'

vi.mock('../../services/api', () => ({
  studyApi: {
    start: vi.fn(),
    consent: vi.fn(),
    save: vi.fn(),
    snapshot: vi.fn(),
    finish: vi.fn(),
    stats: vi.fn(),
    exportUrl: vi.fn(),
  },
}))

describe('studyStore', () => {
  beforeEach(() => {
    useStudyStore.setState({
      step: 'landing',
      participant_code: null,
      experiment: null,
      condition: null,
      loading: false,
      error: null,
      finishStatus: 'idle',
      finishError: null,
      completedAt: null,
    })
    vi.clearAllMocks()
    sessionStorage.clear()
    localStorage.clear()
  })

  it('starts in landing step', () => {
    expect(useStudyStore.getState().step).toBe('landing')
  })

  it('start() advances to consent and stores assignment + study metadata', async () => {
    studyApi.start.mockResolvedValue({
      data: {
        participant_code: 'TH_123_abcd',
        study_slug: 'effort-justification',
        study_title: 'Effort Justification & Behavioral Persistence',
        experiment: 'treasure_hunt',
        condition: 'BASELINE',
      },
    })
    await useStudyStore.getState().start()
    const s = useStudyStore.getState()
    expect(studyApi.start).toHaveBeenCalledWith(null, null)
    expect(s.participant_code).toBe('TH_123_abcd')
    expect(s.study_slug).toBe('effort-justification')
    expect(s.study_title).toBe('Effort Justification & Behavioral Persistence')
    expect(s.experiment).toBe('treasure_hunt')
    expect(s.condition).toBe('BASELINE')
    expect(s.step).toBe('consent')
    expect(s.loading).toBe(false)
  })

  it('start(slug) forwards the slug to the API', async () => {
    studyApi.start.mockResolvedValue({
      data: { participant_code: 'X', experiment: 'e', condition: 'c', study_slug: 'foo' },
    })
    await useStudyStore.getState().start('foo')
    expect(studyApi.start).toHaveBeenCalledWith('foo', null)
  })

  it('start() captures error message and stays on landing', async () => {
    studyApi.start.mockRejectedValue({
      response: { data: { error: { message: 'rate limited' } } },
    })
    await useStudyStore.getState().start()
    const s = useStudyStore.getState()
    expect(s.error).toBe('rate limited')
    expect(s.step).toBe('landing')
    expect(s.participant_code).toBeNull()
  })

  it('submitConsent() requires an active participant_code', async () => {
    const ok = await useStudyStore.getState().submitConsent()
    expect(ok).toBe(false)
    expect(useStudyStore.getState().error).toMatch(/no active session/i)
    expect(studyApi.consent).not.toHaveBeenCalled()
  })

  it('submitConsent() POSTs consented:true and advances to game', async () => {
    useStudyStore.setState({ participant_code: 'TH_x', step: 'consent' })
    studyApi.consent.mockResolvedValue({ data: { ok: true } })
    const ok = await useStudyStore.getState().submitConsent()
    expect(ok).toBe(true)
    // Must send consented:true so the backend stamps consent_given_at —
    // without it the /finish gate (fix/study-finish-quota-poison) would 403.
    expect(studyApi.consent).toHaveBeenCalledWith('TH_x', { consented: true, demographics: null })
    expect(useStudyStore.getState().step).toBe('game')
  })

  it('submitDemographics() POSTs demographics-only (no consented flag) and advances to debrief', async () => {
    useStudyStore.setState({ participant_code: 'TH_x', step: 'demographics' })
    studyApi.consent.mockResolvedValue({ data: { ok: true } })
    const ok = await useStudyStore.getState().submitDemographics({ age: 25 })
    expect(ok).toBe(true)
    // Demographics POST must NOT include consented:true so a scripted client
    // can't retroactively stamp consent on a participant who skipped the
    // consent screen.
    expect(studyApi.consent).toHaveBeenCalledWith('TH_x', { demographics: { age: 25 } })
    expect(useStudyStore.getState().step).toBe('debrief')
  })

  it('submitDemographics() requires an active participant_code', async () => {
    const ok = await useStudyStore.getState().submitDemographics({ age: 30 })
    expect(ok).toBe(false)
    expect(useStudyStore.getState().error).toMatch(/no active session/i)
    expect(studyApi.consent).not.toHaveBeenCalled()
  })

  it('markComplete() moves to demographics; finish() posts to /finish and moves to done', async () => {
    useStudyStore.setState({ participant_code: 'TH_x' })
    studyApi.finish.mockResolvedValue({ data: { ok: true, already_completed: false, completed_at: '2026-06-01T12:00:00Z' } })
    useStudyStore.getState().markComplete()
    expect(useStudyStore.getState().step).toBe('demographics')
    await useStudyStore.getState().finish()
    expect(studyApi.finish).toHaveBeenCalledWith('TH_x')
    expect(useStudyStore.getState().step).toBe('done')
  })

  it('PD (iterated_pd) asks demographics BEFORE the game: consent -> demographics -> game -> debrief', async () => {
    useStudyStore.setState({ participant_code: 'PD_x', experiment: 'iterated_pd', step: 'consent' })
    studyApi.consent.mockResolvedValue({ data: { ok: true } })
    await useStudyStore.getState().submitConsent()
    expect(useStudyStore.getState().step).toBe('demographics')
    await useStudyStore.getState().submitDemographics({ age: 25 })
    expect(useStudyStore.getState().step).toBe('game')
    useStudyStore.getState().markComplete()
    expect(useStudyStore.getState().step).toBe('payment')
    useStudyStore.getState().continueFromPayment()
    expect(useStudyStore.getState().step).toBe('debrief')
  })

  it('start() sends platform info and keeps only the platform name client-side', async () => {
    studyApi.start.mockResolvedValue({
      data: { participant_code: 'PD_p', experiment: 'iterated_pd', condition: 'Low 100% Cooperate', platform: 'prolific' },
    })
    const info = { platform: 'prolific', pid: 'PID123', study_id: null, session_id: null }
    await useStudyStore.getState().start('prisoners-dilemma', info)
    expect(studyApi.start).toHaveBeenCalledWith('prisoners-dilemma', info)
    expect(useStudyStore.getState().platform).toBe('prolific')
    expect(JSON.stringify(useStudyStore.getState())).not.toContain('PID123')
  })

  it('finish() stores the completion redirect and payment from the server', async () => {
    useStudyStore.setState({ participant_code: 'PD_f', step: 'debrief' })
    const completion = { platform: 'prolific', code: 'C1', redirect_url: 'https://app.prolific.com/submissions/complete?cc=C1' }
    studyApi.finish.mockResolvedValue({
      data: { ok: true, completed_at: '2026-10-05T12:00:00Z', completion, payment: { base_cents: 600, bonus_cents: 25, total_cents: 625 } },
    })
    await useStudyStore.getState().finish()
    expect(useStudyStore.getState().completion).toEqual(completion)
    expect(useStudyStore.getState().payment.total_cents).toBe(625)
    expect(useStudyStore.getState().step).toBe('done')
  })

  it('finish() transitions pending -> success and records completedAt', async () => {
    useStudyStore.setState({ participant_code: 'TH_x', step: 'debrief' })
    let resolveFinish
    const finishPromise = new Promise((r) => { resolveFinish = r })
    studyApi.finish.mockReturnValue(finishPromise)

    const inflight = useStudyStore.getState().finish()
    // While pending, status should reflect the in-flight call.
    expect(useStudyStore.getState().finishStatus).toBe('pending')
    expect(useStudyStore.getState().step).toBe('debrief')

    resolveFinish({ data: { ok: true, already_completed: false, completed_at: '2026-06-01T12:00:00Z' } })
    await inflight

    const s = useStudyStore.getState()
    expect(s.finishStatus).toBe('success')
    expect(s.completedAt).toBe('2026-06-01T12:00:00Z')
    expect(s.step).toBe('done')
    expect(s.finishError).toBeNull()
  })

  it('finish() transitions pending -> error and does NOT advance step on api error', async () => {
    useStudyStore.setState({ participant_code: 'TH_x', step: 'debrief' })
    studyApi.finish.mockRejectedValue({
      response: { data: { error: { message: 'server exploded' } } },
    })
    await useStudyStore.getState().finish()
    const s = useStudyStore.getState()
    expect(s.finishStatus).toBe('error')
    expect(s.finishError).toBe('server exploded')
    // Critical: stay on debrief so the user can retry; do NOT slip to 'done'
    // (the old behaviour silently advanced even on failure).
    expect(s.step).toBe('debrief')
  })

  it('finish() falls back to err.message when no response payload', async () => {
    useStudyStore.setState({ participant_code: 'TH_x', step: 'debrief' })
    studyApi.finish.mockRejectedValue(new Error('network'))
    await useStudyStore.getState().finish()
    const s = useStudyStore.getState()
    expect(s.finishStatus).toBe('error')
    expect(s.finishError).toBe('network')
    expect(s.step).toBe('debrief')
  })

  it('reset() clears participant state', () => {
    useStudyStore.setState({
      participant_code: 'X',
      experiment: 'treasure_hunt',
      condition: 'BASELINE',
      step: 'done',
    })
    useStudyStore.getState().reset()
    const s = useStudyStore.getState()
    expect(s.participant_code).toBeNull()
    expect(s.experiment).toBeNull()
    expect(s.step).toBe('landing')
  })
})

describe('studyStore partialize — finish state localStorage persistence', () => {
  // Read the partialize function directly from the persist config to test the
  // coercion logic without needing a real localStorage write/read cycle.
  // Zustand's persist middleware attaches the config to the store via
  // useStudyStore.persist.getOptions(). We fall back to extracting partialize
  // from the store's _customPartialize helper if the API isn't available.
  function getPartialize() {
    // Access the persist options Zustand exposes on the store object.
    return useStudyStore.persist?.getOptions?.()?.partialize
  }

  it('partialize emits finishStatus=error so a reopened tab shows the retry banner', () => {
    const partialize = getPartialize()
    const state = {
      step: 'debrief',
      participant_code: 'TH_x',
      study_slug: 'ej',
      study_title: 'EJ',
      experiment: 'treasure_hunt',
      condition: 'BASELINE',
      finishStatus: 'error',
      finishError: 'server exploded',
      completedAt: null,
    }
    const persisted = partialize(state)
    expect(persisted.finishStatus).toBe('error')
    expect(persisted.finishError).toBe('server exploded')
  })

  it('partialize coerces finishStatus=pending to idle so a reopened tab never shows a stuck spinner', () => {
    const partialize = getPartialize()
    const state = {
      step: 'debrief',
      participant_code: 'TH_x',
      study_slug: 'ej',
      study_title: 'EJ',
      experiment: 'treasure_hunt',
      condition: 'BASELINE',
      finishStatus: 'pending',
      finishError: null,
      completedAt: null,
    }
    const persisted = partialize(state)
    expect(persisted.finishStatus).toBe('idle')
  })

  it('partialize preserves finishStatus=success so a reopened tab does not show the Try-again banner', () => {
    const partialize = getPartialize()
    const state = {
      step: 'done',
      participant_code: 'TH_x',
      study_slug: 'ej',
      study_title: 'EJ',
      experiment: 'treasure_hunt',
      condition: 'BASELINE',
      finishStatus: 'success',
      finishError: null,
      completedAt: '2026-06-01T12:00:00Z',
    }
    const persisted = partialize(state)
    expect(persisted.finishStatus).toBe('success')
    expect(persisted.completedAt).toBe('2026-06-01T12:00:00Z')
  })
})
