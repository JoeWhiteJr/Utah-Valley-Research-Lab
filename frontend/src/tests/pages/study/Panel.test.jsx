// Prolific / Qualtrics Panels integration (UVRL-T010): URL param capture,
// Done-page completion redirect, and the PD payment summary screen.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { readPlatformParams } from '../../../pages/study/platformParams'
import StudyLanding from '../../../pages/study/Landing'
import StudyDone, { REDIRECT_COUNTDOWN_SECONDS } from '../../../pages/study/Done'
import StudyPayment from '../../../pages/study/Payment'
import { useStudyStore } from '../../../store/studyStore'
import { studyApi } from '../../../services/api'

vi.mock('../../../services/api', () => ({
  studyApi: {
    start: vi.fn(),
    consent: vi.fn(),
    save: vi.fn(),
    snapshot: vi.fn(),
    finish: vi.fn(),
    paymentSummary: vi.fn(),
  },
}))

const params = (qs) => new URLSearchParams(qs)

describe('readPlatformParams', () => {
  it('reads Prolific PROLIFIC_PID, STUDY_ID, SESSION_ID', () => {
    expect(readPlatformParams(params('slug=x&PROLIFIC_PID=abc123&STUDY_ID=s1&SESSION_ID=se1'))).toEqual({
      platform: 'prolific', pid: 'abc123', study_id: 's1', session_id: 'se1',
    })
  })

  it('reads a Qualtrics Panels link (panel=qualtrics&panel_pid=...)', () => {
    expect(readPlatformParams(params('panel=Qualtrics&panel_pid=R_9'))).toEqual({
      platform: 'qualtrics', pid: 'R_9', study_id: null, session_id: null,
    })
  })

  it('returns null without a platform ID (testers)', () => {
    expect(readPlatformParams(params('slug=prisoners-dilemma'))).toBeNull()
    expect(readPlatformParams(params('panel=qualtrics'))).toBeNull()
    expect(readPlatformParams(params('PROLIFIC_PID=%20'))).toBeNull()
  })
})

describe('Landing passes the platform ID to start()', () => {
  it('sends Prolific params with the slug', () => {
    const start = vi.fn()
    useStudyStore.setState({ start, loading: false, error: null })
    render(
      <MemoryRouter initialEntries={['/study?slug=prisoners-dilemma&PROLIFIC_PID=pp1&STUDY_ID=st1&SESSION_ID=se1']}>
        <StudyLanding />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: /begin study/i }))
    expect(start).toHaveBeenCalledWith('prisoners-dilemma', {
      platform: 'prolific', pid: 'pp1', study_id: 'st1', session_id: 'se1',
    })
  })

  it('sends null when the link has no platform ID', () => {
    const start = vi.fn()
    useStudyStore.setState({ start, loading: false, error: null })
    render(
      <MemoryRouter initialEntries={['/study?slug=prisoners-dilemma']}>
        <StudyLanding />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: /begin study/i }))
    expect(start).toHaveBeenCalledWith('prisoners-dilemma', null)
  })
})

describe('Done page completion redirect', () => {
  const REDIRECT = 'https://app.prolific.com/submissions/complete?cc=C1PANEL2'
  let assignSpy

  beforeEach(() => {
    vi.useFakeTimers()
    assignSpy = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign: assignSpy })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('with a platform completion: shows the platform code, a Return button, and auto-redirects', () => {
    useStudyStore.setState({
      participant_code: 'PD_123',
      study_title: 'Decision-Making in Repeated Business Interactions',
      completion: { platform: 'prolific', code: 'C1PANEL2', redirect_url: REDIRECT },
      reset: vi.fn(),
    })
    render(<StudyDone />)
    expect(screen.getByText('C1PANEL2')).toBeInTheDocument()
    expect(screen.queryByText('PD_123')).toBeNull()
    expect(screen.getByRole('link', { name: 'Return to Prolific' })).toHaveAttribute('href', REDIRECT)
    expect(assignSpy).not.toHaveBeenCalled()
    for (let i = 0; i < REDIRECT_COUNTDOWN_SECONDS; i += 1) {
      act(() => { vi.advanceTimersByTime(1000) })
    }
    expect(assignSpy).toHaveBeenCalledWith(REDIRECT)
  })

  it('without a platform completion: shows the participant code and never redirects', () => {
    useStudyStore.setState({
      participant_code: 'PD_456',
      study_title: 'x',
      completion: null,
      reset: vi.fn(),
    })
    render(<StudyDone />)
    expect(screen.getByText('PD_456')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /return to prolific/i })).toBeNull()
    act(() => { vi.advanceTimersByTime(30000) })
    expect(assignSpy).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toMatch(/—/)
  })
})

describe('PD payment summary screen', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loads the server summary and shows base, bonus, total', async () => {
    studyApi.paymentSummary.mockResolvedValue({ data: { base_cents: 600, bonus_cents: 350, total_cents: 950 } })
    useStudyStore.setState({
      participant_code: 'PD_789', experiment: 'iterated_pd', step: 'payment',
      payment: null, loading: false, error: null,
    })
    render(<StudyPayment />)
    await waitFor(() => expect(screen.getByText('$9.50')).toBeInTheDocument())
    expect(studyApi.paymentSummary).toHaveBeenCalledWith('PD_789')
    expect(screen.getByText('Base payment')).toBeInTheDocument()
    expect(screen.getByText('$6.00')).toBeInTheDocument()
    expect(screen.getByText('$3.50')).toBeInTheDocument()
    expect(screen.getByText(/paid through the platform's bonus feature within 7 days of completion/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/—/)

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(useStudyStore.getState().step).toBe('debrief')
  })

  it('shows an error with a retry when the summary fails', async () => {
    studyApi.paymentSummary.mockRejectedValue({ response: { data: { error: { message: 'No game rounds recorded' } } } })
    useStudyStore.setState({ participant_code: 'PD_000', experiment: 'iterated_pd', payment: null, error: null })
    render(<StudyPayment />)
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No game rounds recorded'))
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
  })
})
