// Recruitment-platform URL params (UVRL-T010).
//
// Prolific appends its standard params to the study link:
//   /study?slug=...&PROLIFIC_PID={{%PROLIFIC_PID%}}&STUDY_ID={{%STUDY_ID%}}&SESSION_ID={{%SESSION_ID%}}
// Qualtrics Panels (fallback) links use a generic form:
//   /study?slug=...&panel=qualtrics&panel_pid=<respondent id>[&panel_study_id=..][&panel_session_id=..]
// (`panel_pid`, not `pid`: inside the game iframe `pid` already means the
// UVRL participant code.)
//
// Returns null when no platform ID is present (testers). The ID is only sent
// to /study/start, which stores it apart from responses; it is never kept in
// the persisted study store.

export const PLATFORM_NAMES = Object.freeze({ prolific: 'Prolific', qualtrics: 'Qualtrics' })

function clean(value) {
  const trimmed = (value || '').trim()
  return trimmed || null
}

export function readPlatformParams(searchParams) {
  const prolificPid = clean(searchParams.get('PROLIFIC_PID'))
  if (prolificPid) {
    return {
      platform: 'prolific',
      pid: prolificPid,
      study_id: clean(searchParams.get('STUDY_ID')),
      session_id: clean(searchParams.get('SESSION_ID')),
    }
  }
  const panel = clean(searchParams.get('panel'))?.toLowerCase()
  const panelPid = clean(searchParams.get('panel_pid'))
  if (panel === 'qualtrics' && panelPid) {
    return {
      platform: 'qualtrics',
      pid: panelPid,
      study_id: clean(searchParams.get('panel_study_id')),
      session_id: clean(searchParams.get('panel_session_id')),
    }
  }
  return null
}
