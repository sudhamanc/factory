import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, mkdirSync, openSync, opendirSync, readSync } from 'node:fs';
import { posix } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { recordPath, transaction } from './cli/records.mjs';
import { validChange, validRun } from './identity.mjs';

const axes = ['reachability', 'preconditions', 'controls', 'scope', 'alternatives'];
const outcomes = ['supported', 'contradicted', 'unknown'];
const sha = (data) => createHash('sha256').update(data).digest('hex');
const limit = 8 * 1024 * 1024;

// Work is bounded even for untrusted directories or a file growing during a read.
function* entries(dir) {
  const handle = opendirSync(dir);
  try {
    let item;
    while ((item = handle.readSync())) yield item;
  } finally {
    handle.closeSync();
  }
}

function document(file, remaining = limit) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > remaining) throw Error('Invalid or oversized validation document');
    const data = Buffer.alloc(stat.size + 1);
    let total = 0;
    while (total < data.length) {
      const bytes = readSync(fd, data, total, data.length - total, null);
      if (!bytes) break;
      total += bytes;
    }
    if (total !== stat.size) throw Error('Validation document changed during read');
    const body = data.subarray(0, total);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(body);
    if (!text.trim() || text.includes('\0')) throw Error('Empty or invalid validation document');
    return { digest: sha(body), size: total, text };
  } finally {
    closeSync(fd);
  }
}

function changeDirectory(root, config, change) {
  if (!validChange(change)) throw Error('Invalid change for spec validation');
  const dir = recordPath(root, config.paths.changes, change);
  if (existsSync(dir)) return dir;
  const archive = recordPath(root, config.paths.changes, 'archive');
  let match;
  if (existsSync(archive)) {
    let count = 0;
    for (const entry of entries(archive)) {
      if (++count > 10000) throw Error('Archive scan limit exceeded');
      if (entry.name.replace(/^\d{4}-\d{2}-\d{2}-/, '') !== change) continue;
      if (match || !entry.isDirectory()) throw Error('Expected one archive for spec validation');
      match = recordPath(archive, entry.name);
    }
  }
  if (!match) throw Error('Missing change for spec validation');
  return match;
}

// Hash names relative to the change so archiving cannot change the digest.
// OpenSpec validation remains responsible for the full scenario grammar.
export function specDigest(root, config, change, sourceDigest) {
  const base = changeDirectory(root, config, change);
  const files = ['proposal.md'];
  let count = 0;
  function collect(dir, depth) {
    if (depth > 16) throw Error('Spec directory depth limit exceeded');
    for (const entry of entries(recordPath(base, dir))) {
      if (++count > 2048) throw Error('Spec directory entry limit exceeded');
      if (entry.name.startsWith('.') || entry.name.includes('\\')) throw Error('Unexpected hidden or invalid spec path');
      const path = dir + '/' + entry.name;
      if (entry.isDirectory()) collect(path, depth + 1);
      else if (!entry.isFile()) throw Error('Linked or non-regular spec path');
      else if (/\.md$/i.test(path)) files.push(path);
    }
  }
  collect('specs', 0);
  let remaining = limit;
  let hasScenario = false;
  const hash = createHash('sha256');
  for (const path of files.sort()) {
    const { text, size, digest } = document(recordPath(base, path), remaining);
    if (digest === sourceDigest) throw Error('Circular evidence: source duplicates a proposal or spec');
    remaining -= size;
    if (path !== 'proposal.md' && /^####[ \t]+Scenario:[ \t]*\S/im.test(text)) hasScenario = true;
    hash.update(JSON.stringify([path, digest]));
  }
  if (!hasScenario) throw Error('Spec validation requires at least one scenario');
  return hash.digest('hex');
}

const meaningful = (v) => typeof v === 'string' && v.length <= 2048 && /\S/.test(v) &&
  !/^(?:n\/a|none|unknown|todo|tbd|pass|yes|supported|<[^>]+>|-+)$/i.test(v.trim());

function sourcePath(source) {
  if (!meaningful(source) || source !== source.trim() || /[\p{Cc}\\:]/u.test(source))
    throw Error('Expected an independent source document');
  const [file, anchor, ...other] = source.split('#');
  const parts = file.split('/');
  if (other.length || anchor === '' || !/\.mdx?$/i.test(file) ||
      parts.some((part) => !part || part.startsWith('.') ||
        /^(?:openspec|specs?|changes|node_modules|build|dist|generated|coverage|vendor|secrets?|credentials?|proposal\.md|spec\.md|(?:secrets?|credentials?)\.mdx?)$/i.test(part)))
    throw Error('Expected independent project Markdown outside proposal, specs and generated records');
  return file;
}

// A well-formed challenge can refute a proposal. Only unanimous support permits PASS.
export function validateChallenge(value) {
  sourcePath(value?.source);
  if (!meaningful(value.counterexample)) throw Error('Missing counterexample for spec validation');
  let supported = true;
  for (const key of axes) {
    const axis = value[key];
    if (!outcomes.includes(axis?.outcome) || !meaningful(axis.evidence)) throw Error('Invalid spec validation axis ' + key);
    if (axis.outcome !== 'supported') supported = false;
  }
  return supported;
}

export function sourceHash(root, config, source) {
  const path = sourcePath(source);
  const { changes, board, state } = config.paths;
  for (const prefix of [changes, posix.join(posix.dirname(changes), 'specs'), board, state]) {
    if (path.toLowerCase().startsWith(prefix.toLowerCase() + '/')) throw Error('Source must be independent of change records');
  }
  return document(recordPath(root, path)).digest;
}

export function validationInputs(root, config, change, source) {
  const sourceDigest = sourceHash(root, config, source);
  return { change, specDigest: specDigest(root, config, change, sourceDigest), sourceDigest };
}

function ledger(root, config, change) {
  if (!validChange(change)) throw Error('Invalid change for spec validation');
  return recordPath(root, config.paths.state, 'spec-validation-' + change + '.sqlite');
}

const SCHEMA = 'CREATE TABLE IF NOT EXISTS validations (key TEXT PRIMARY KEY, feature TEXT, status TEXT, specDigest TEXT, source TEXT, sourceDigest TEXT, challengeDigest TEXT)';

/**
 * Record that a person accepts the current proposal and scenarios without a
 * validator PASS. It holds for exactly these texts and until the next verdict.
 */
export function acceptSpec(root, config, change) {
  const file = ledger(root, config, change);
  const digest = specDigest(root, config, change);
  mkdirSync(recordPath(root, config.paths.state), { recursive: true, mode: 0o700 });
  return transaction(file, (db) => {
    db.exec(SCHEMA);
    const key = randomUUID() + ':1';
    db.prepare("INSERT INTO validations VALUES (?,?,'ACCEPTED',?,NULL,NULL,NULL)").run(key, change, digest);
    return { key, change, specDigest: digest, accepted: true };
  });
}

export function recordValidation(root, config, result) {
  const { agent, stage, change, status, run, attempt, challenge } = result;
  if (agent !== 'spec-validator' || stage !== 'validate-spec') throw Error('Wrong spec validation owner or stage');
  if (!validRun(run) || !Number.isSafeInteger(attempt) || attempt < 1 ||
      !['PASS', 'FAIL', 'CHANGES_REQUESTED', 'BLOCKED'].includes(status)) throw Error('Invalid spec validation handoff');
  const file = ledger(root, config, change);
  const key = run + ':' + attempt;
  const pass = status === 'PASS';
  if (pass && !validateChallenge(challenge)) throw Error('Unresolved spec challenge cannot pass');
  mkdirSync(recordPath(root, config.paths.state), { recursive: true, mode: 0o700 });
  return transaction(file, (db) => {
    db.exec(SCHEMA);
    if (db.prepare('SELECT 1 FROM validations WHERE key=?').get(key)) throw Error('Duplicate handoff');
    // A failed or blocked validation supersedes approval even if inputs disappeared.
    const source = pass ? sourcePath(challenge.source) : null;
    const { specDigest: digest, sourceDigest } = pass ? validationInputs(root, config, change, source)
      : { specDigest: null, sourceDigest: null };
    if (pass && digest !== result.specDigest) throw Error('Proposal or specs changed before validation handoff');
    if (pass && sourceDigest !== result.sourceDigest) throw Error('Independent source changed before validation handoff');
    db.prepare('INSERT INTO validations VALUES (?,?,?,?,?,?,?)').run(
      key, change, status, digest, source, sourceDigest, pass ? sha(JSON.stringify(challenge)) : null,
    );
    return { key, change, stage, status, specDigest: digest };
  });
}

export function requireValidation(root, config, change) {
  const file = ledger(root, config, change);
  if (!existsSync(file)) throw Error('Missing spec validation for ' + change);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=2500');
    const row = db.prepare('SELECT * FROM validations ORDER BY rowid DESC LIMIT 1').get();
    // A person's acceptance has no source document: the person states the intent.
    if (row?.feature === change && row.status === 'ACCEPTED' && row.specDigest === specDigest(root, config, change))
      return { key: row.key, change, specDigest: row.specDigest, accepted: true };
    if (row?.feature !== change || row.status !== 'PASS' || row.specDigest !== specDigest(root, config, change, row.sourceDigest) ||
        row.sourceDigest !== sourceHash(root, config, row.source)) throw Error('Missing or stale spec validation for ' + change);
    return { key: row.key, change, specDigest: row.specDigest };
  } finally {
    db.close();
  }
}
