// How current each record is, from recorded activity times only.
// A missing time is reported as unknown, never as recent or stale.
const MINUTE = 60000;
export const LIMITS = { run: 15 * MINUTE, work: 24 * 60 * MINUTE };
export const LEVELS = ['live', 'waiting', 'recent', 'unknown', 'stale', 'idle', 'done'];

const ms = (t) => {
  const n = typeof t === 'number' ? t : Date.parse(t);
  return Number.isFinite(n) ? n : null;
};
export const latest = (times) => times.map(ms).reduce((a, b) => (b !== null && (a === null || b > a) ? b : a), null);

const aged = (at, limit, now) => (at === null ? 'unknown' : now - at > limit ? 'stale' : 'recent');

/** Sessions OpenCode reports as running for this run's role. One without a known feature cannot be tied to the run. */
function sessionFor(run, sessions) {
  const same = sessions.filter((s) => s.state === 'Running' && s.role === run.agent);
  if (same.some((s) => s.change === run.change)) return 'match';
  return same.some((s) => !s.change) ? 'possible' : null;
}

export function runFreshness(run, sessions = [], now = Date.now()) {
  const at = ms(run.time);
  if (run.state === 'complete') return { level: 'done', at, why: 'Finished' };
  if (run.state === 'paused') return { level: 'waiting', at, why: 'Paused until someone resumes it' };
  if (run.state === 'failed' && run.actions?.includes('retry')) return { level: 'waiting', at, why: 'Failed. Its session waits for you to retry it' };
  if (run.state === 'running') {
    if (!run.stale) return { level: 'live', at, why: 'Reported in within the last minute' };
    const session = sessionFor(run, sessions);
    if (session === 'match') return { level: 'live', at, why: 'Quiet, but its OpenCode session is running' };
    if (session === 'possible' && aged(at, LIMITS.run, now) === 'stale')
      return { level: 'unknown', at, why: 'No contact, but this role has a session running for an unnamed feature' };
  }
  const level = aged(at, LIMITS.run, now);
  const failed = run.state === 'failed' ? 'Failed. ' : '';
  return {
    level,
    at,
    why: failed + { stale: 'No contact for over 15 minutes', recent: 'Last contact within 15 minutes', unknown: 'No contact time recorded' }[level],
  };
}

export function sessionFreshness(session, now = Date.now()) {
  const at = ms(session.updated);
  if (session.state === 'Running') return { level: 'live', at, why: 'OpenCode reports it running' };
  if (session.state === 'Archived') return { level: 'done', at, why: 'Archived in OpenCode' };
  const level = aged(at, LIMITS.work, now);
  return { level, at, why: { stale: 'No activity for over 24 hours', recent: 'Active within 24 hours', unknown: 'No activity time recorded' }[level] };
}

export function threadFreshness(thread, now = Date.now()) {
  const at = ms(thread.ts);
  if (thread.yours) return { level: 'waiting', at, why: 'Waiting for your reply or decision' };
  if (!thread.open) return { level: 'done', at, why: 'Nothing left to do' };
  const level = aged(at, LIMITS.work, now);
  return { level, at, why: { stale: 'Open, with no reply for over 24 hours', recent: 'Open, active within 24 hours', unknown: 'Open, no time recorded' }[level] };
}

/** `runs`, `sessions` and `threads` belong to this feature. `unnamed` holds sessions with no known feature. */
export function featureFreshness(card, { runs = [], sessions = [], threads = [], unnamed = [] } = {}, now = Date.now()) {
  const reported = latest([card.ts, card.factoryLast?.ts, ...(card.entries || []).map((e) => e.ts)]);
  if (card.archived) return { level: 'done', at: reported, why: 'Finished' };
  const at = latest([
    reported,
    card.reservation?.started,
    // The commit time belongs to the feature only in its own checkout.
    card.wt === `change/${card.id}` ? card.commit : null,
    ...runs.map((r) => r.time),
    ...sessions.map((s) => s.updated),
    ...threads.map((t) => t.ts),
  ]);
  if (card.state === 'Parked') return { level: 'idle', at: latest([card.parked?.time]) ?? at, why: 'Parked on purpose' };
  if (runs.some((r) => runFreshness(r, sessions, now).level === 'live') || sessions.some((s) => s.state === 'Running'))
    return { level: 'live', at, why: 'An agent is working on it' };
  const mine = threads.find((t) => t.yours);
  if (mine) return { level: 'waiting', at, why: 'An open message needs your answer' };
  const held = runs.map((r) => runFreshness(r, unnamed, now)).find((f) => f.level === 'waiting');
  if (held) return { level: 'waiting', at, why: held.why };
  if (/^BLOCKED/.test(card.status || '') && card.state === 'Blocked')
    return { level: 'waiting', at, why: 'Its last report asks for a decision' };
  if (card.integrationPending) return { level: 'waiting', at, why: 'Finished, waiting to be merged and released' };
  if (['Ready to start', 'Waiting'].includes(card.state)) return { level: 'idle', at, why: 'Not started' };
  const level = aged(at, LIMITS.work, now);
  if (level === 'stale' && runs.some((r) => runFreshness(r, unnamed, now).level === 'unknown'))
    return { level: 'unknown', at, why: 'No contact, but a session for an unnamed feature may be working on it' };
  return { level, at, why: { stale: 'No activity for over 24 hours', recent: 'Active within 24 hours', unknown: 'No activity time recorded' }[level] };
}

/** Current records first, stale and finished last, newest first within each level. */
export const byFreshness = (a, b) =>
  LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) || (b.at ?? -Infinity) - (a.at ?? -Infinity);

export function ago(at, now = Date.now()) {
  if (!Number.isFinite(at)) return 'time unknown';
  const minutes = Math.floor((now - at) / MINUTE);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} days ago`;
}
