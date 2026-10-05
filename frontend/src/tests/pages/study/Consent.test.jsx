import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import StudyConsent from '../../../pages/study/Consent'
import { useStudyStore } from '../../../store/studyStore'

vi.mock('../../../services/api', () => ({
  studyApi: {
    start: vi.fn(),
    consent: vi.fn(),
    save: vi.fn(),
    snapshot: vi.fn(),
    stats: vi.fn(),
    exportUrl: vi.fn(),
  },
}))

function resetStore(patch = {}) {
  useStudyStore.setState({
    step: 'consent',
    participant_code: 'TH_test',
    experiment: 'treasure_hunt',
    condition: 'BASELINE',
    loading: false,
    error: null,
    submitConsent: vi.fn(),
    ...patch,
  })
}

describe('StudyConsent Decline ConfirmDialog', () => {
  beforeEach(() => {
    resetStore()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('opens the ConfirmDialog when "Decline" is clicked', () => {
    render(<StudyConsent />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^decline$/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('Decline to participate?')).toBeInTheDocument()
  })

  it('closes the dialog without navigating when "Go back" is clicked', () => {
    const hrefSpy = vi.fn()
    vi.stubGlobal('location', { ...window.location, set href(v) { hrefSpy(v) } })

    render(<StudyConsent />)
    fireEvent.click(screen.getByRole('button', { name: /^decline$/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /go back/i }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(hrefSpy).not.toHaveBeenCalled()
  })

  it('navigates to "/" when "Decline" is confirmed in the dialog', () => {
    const hrefSpy = vi.fn()
    vi.stubGlobal('location', { ...window.location, set href(v) { hrefSpy(v) } })

    render(<StudyConsent />)
    fireEvent.click(screen.getByRole('button', { name: /^decline$/i }))
    // Both the trigger button and the dialog confirm share the label "Decline".
    // Target the one inside the dialog.
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /^decline$/i }))
    expect(hrefSpy).toHaveBeenCalledWith('/')
  })

  it('does not invoke submitConsent when Decline trigger is clicked', () => {
    const submitConsentSpy = vi.fn()
    resetStore({ submitConsent: submitConsentSpy })
    render(<StudyConsent />)
    fireEvent.click(screen.getByRole('button', { name: /^decline$/i }))
    expect(submitConsentSpy).not.toHaveBeenCalled()
  })
})

describe('StudyConsent IRB text per study', () => {
  beforeEach(() => {
    resetStore()
  })

  it('EJ consent: panel-only draft text, Dr. Witt + Office of Research, no student/credit wording', () => {
    render(<StudyConsent />)
    expect(screen.getByText('A Study of Decision-Making in Short Online Tasks')).toBeInTheDocument()
    expect(screen.getByText(/You will receive/).textContent).toMatch(/\$3\.00, paid through Prolific/)
    expect(screen.getAllByText('Phillip.Witt@uvu.edu').length).toBeGreaterThan(0)
    expect(screen.getByText(/801-863-8000, extension 4900/)).toBeInTheDocument()
    expect(screen.getByText(/is your consent to take part/)).toBeInTheDocument()
    expect(screen.getByText('I am at least 18 years old and I agree to participate in this study.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'I agree, start the task' })).toBeInTheDocument()
    const text = document.body.textContent
    expect(text).not.toMatch(/student|credit|instructor|gift card|anonymous|DRAFT|david\.benson/i)
    expect(text).not.toMatch(/\u2014/)
  })

  it('PD consent: PD draft with $6.00 base + bonus, continuing-is-consent statement', () => {
    resetStore({ experiment: 'iterated_pd', condition: 'Low 100% Cooperate' })
    render(<StudyConsent />)
    expect(screen.getAllByText('Decision-Making in Repeated Business Interactions').length).toBeGreaterThan(0)
    expect(screen.getByText(/\$6\.00, the same for everyone/)).toBeInTheDocument()
    expect(screen.getByText(/and continuing means that you consent to participate/)).toBeInTheDocument()
    expect(screen.getByText('I am at least 18 years old and I agree to participate')).toBeInTheDocument()
    expect(screen.getByText(/play a series of short strategy games with a partner named Chris/)).toBeInTheDocument()
    const text = document.body.textContent
    expect(text).not.toMatch(/Festinger|treasure chests/)
    expect(text).not.toMatch(/student|credit|instructor|gift card|anonymous/i)
    expect(text).not.toMatch(/\u2014/)
  })
})
