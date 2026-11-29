// Automatic deletion of platform IDs and unfinished sessions (PD IRB revision
// 2026-11-28). For every study whose config sets `data_retention_days`:
//   - sessions that never finished, older than the window, are deleted
//     outright (participant row; assignments, responses, snapshots and the
//     platform ID go with it through ON DELETE CASCADE);
//   - completed sessions keep their de-identified answers and lose only the
//     platform-ID row once completion is older than the window.
// Runs at boot and then hourly from index.js, so nothing outlives the window
// by more than an hour.

const db = require('../config/database');
const logger = require('../config/logger');
const { STUDIES } = require('../research-studies');

const RUN_EVERY_MS = 60 * 60 * 1000;

async function purgeExpiredStudyData() {
  const totals = { unfinished_sessions: 0, platform_ids: 0 };
  for (const config of Object.values(STUDIES)) {
    const days = config.data_retention_days;
    if (!Number.isInteger(days) || days < 1) continue;

    const unfinished = await db.query(
      `DELETE FROM study_participants p
       USING studies s
       WHERE s.id = p.study_id AND s.slug = $1
         AND p.completed_at IS NULL
         AND p.created_at < NOW() - make_interval(days => $2)`,
      [config.slug, days]
    );
    const ids = await db.query(
      `DELETE FROM study_platform_ids pi
       USING study_participants p, studies s
       WHERE p.participant_code = pi.participant_code
         AND s.id = pi.study_id AND s.slug = $1
         AND p.completed_at IS NOT NULL
         AND p.completed_at < NOW() - make_interval(days => $2)`,
      [config.slug, days]
    );
    totals.unfinished_sessions += unfinished.rowCount;
    totals.platform_ids += ids.rowCount;
  }
  if (totals.unfinished_sessions || totals.platform_ids) {
    logger.info(totals, 'study retention: expired data deleted');
  }
  return totals;
}

function startRetentionSchedule() {
  const run = () => purgeExpiredStudyData()
    .catch((err) => logger.error({ err }, 'study retention: purge failed'));
  run();
  const timer = setInterval(run, RUN_EVERY_MS);
  timer.unref();
  return timer;
}

module.exports = { purgeExpiredStudyData, startRetentionSchedule };
