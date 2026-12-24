#!/usr/bin/env node
/**
 * Software factory collaboration board — CLI (`software-factory board …`).
 *
 * A file-backed, threadable message board for factory agents (and the human)
 * to raise questions, challenges, red flags, answers and decisions. The board
 * is the dialogue record; the handoff block in AGENTS.md §4.3 remains the
 * verdict channel.
 *
 * Storage: <paths.board>/m-NNNN.json (default .factory/board/messages), one file per message.
 *
 * Usage:
 *   software-factory board post   --author <agent> --kind <kind> --subject <s> [--body <b> | --body-file <f>] [--thread <id>] [--refs <a,b>] [--to <agent[,agent]>] [--change <id> [--run <recipient-run>] [--assignment <id>]] [--stage <stage>] [--severity <sev>] [--owner <agent>]
 *   software-factory board reply  --id <root-id> --author <agent> [--kind <kind>] [--body <b> | --body-file <f>] [--to <agent[,agent]>]
 *   software-factory board list   [--kind <kind>] [--thread <id>] [--open] [--status <s>] [--change <id> [--run <run>] [--assignment <id>]] [--limit <n>] [--json]
 *   software-factory board threads [--open] [--to <agent>] [--change <id> [--run <run>] [--assignment <id>]] [--json]
 *   software-factory board show   <id> [--json]
 *   software-factory board ack    <id> --by <agent>            # open -> acked (addressee acknowledges)
 *   software-factory board fix    <id> --by <agent>            # -> fixed (owner posts the fix)
 *   software-factory board verify <id> --by <agent>            # fixed -> verified (RAISER confirms)
 *   software-factory board close  <id> --by <agent> [--force]  # verified -> closed (RAISER closes; --force = factory arbitration)
 *   software-factory board reopen <id> --by <agent>            # -> open
 *   software-factory board resolve <id> [--by <agent>]         # legacy alias for close (permissive)
 *
 * Kinds: message | question | challenge | red-flag | answer | decision | status | review-request
 *
 * Lifecycle (actionable kinds only: question, challenge, red-flag, review-request):
 *   open -> acked -> fixed -> verified -> closed   (fixed -> open on reopen)
 * The raiser of a thread is the one who verifies and closes it (raiser-closes).
 * `verify`/`close` require --by to match the raiser, unless --force (factory).
 */
import { readdir, readFile, writeFile, mkdir, open } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { project } from '../config.mjs';
import { validChange, validRun } from '../identity.mjs';
import { recordPath, reserveMessageId } from './records.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

let ROOT, CONFIG, MSG_DIR;
const execFileP = promisify(execFile);

const USAGE =
  'Usage:\n  software-factory board post   --author <agent> --kind <kind> --subject <s> [--body <b> | --body-file <f>] [--thread <id>] [--refs <a,b>] [--to <agent[,agent]>] [--change <id> [--run <recipient-run>] [--assignment <id>]] [--stage <stage>] [--severity <sev>] [--owner <agent>]\n  software-factory board reply  --id <root-id> --author <agent> [--kind <kind>] [--body <b> | --body-file <f>] [--to <agent[,agent]>]\n  software-factory board list   [--kind <kind>] [--thread <id>] [--open] [--status <s>] [--change <id> [--run <run>] [--assignment <id>]] [--limit <n>] [--json]\n  software-factory board threads [--open] [--to <agent>] [--change <id> [--run <run>] [--assignment <id>]] [--json]\n  software-factory board show   <id> [--json]\n  software-factory board ack    <id> --by <agent>            # open -> acked (addressee acknowledges)\n  software-factory board fix    <id> --by <agent>            # -> fixed (owner posts the fix)\n  software-factory board verify <id> --by <agent>            # fixed -> verified (RAISER confirms)\n  software-factory board close  <id> --by <agent> [--force]  # verified -> closed (RAISER closes; --force = factory arbitration)\n  software-factory board reopen <id> --by <agent>            # -> open\n  software-factory board resolve <id> [--by <agent>]         # legacy alias for close (permissive)\n\nKinds: message | question | challenge | red-flag | answer | decision | status | review-request\nLifecycle (question, challenge, red-flag, review-request): open -> acked -> fixed -> verified -> closed; the raiser verifies and closes.';

const KINDS = ['message', 'question', 'challenge', 'red-flag', 'answer', 'decision', 'status', 'review-request'];
const KIND_ICON = {
  message: '💬',
  question: '❓',
  challenge: '⚔️',
  'red-flag': '🚩',
  answer: '✅',
  decision: '⚖️',
  status: '📣',
  'review-request': '🔍',
};
// Kinds that carry a lifecycle and are tracked to closure.
const LIFECYCLE_KINDS = ['question', 'challenge', 'red-flag', 'review-request'];
const STATUSES = ['open', 'acked', 'fixed', 'verified', 'closed', 'n/a'];
const STATUS_ICON = { open: '🔴', acked: '🟠', fixed: '🟡', verified: '🟢', closed: '✅', 'n/a': '' };

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

export async function loadMessages(dir = MSG_DIR) {
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const msgs = [];
  for (const f of files) {
    try {
      const msg = JSON.parse(await readFile(recordPath(dir, f), 'utf8'));
      if (msg && f === `${msg.id}.json`) msgs.push(msg);
    } catch {
      /* skip corrupt entries rather than dying */
    }
  }
  return msgs;
}

// Existing messages (including imported branches) set a lower bound. Only
// the shared reservation below can arbitrate simultaneous cross-tree posts.
async function boardSequence(root, config) {
  let max = 0;
  const dirs = new Set([recordPath(root, config.paths.board)]);
  let commonDir;
  try {
    const { stdout } = await execFileP('git', ['rev-parse', '--git-common-dir'], { cwd: root });
    commonDir = path.resolve(root, stdout.trimEnd());
  } catch (error) {
    // No Git repository: exclusive file creation suffices in a single tree.
    if (error.code !== 'ENOENT' && !error.stderr?.includes('not a git repository')) throw error;
  }
  if (commonDir) {
    const { stdout } = await execFileP('git', ['worktree', 'list', '--porcelain', '-z'], { cwd: root });
    for (const line of stdout.split('\0')) {
      if (line.startsWith('worktree ')) {
        dirs.add(recordPath(line.slice('worktree '.length), config.paths.board));
      }
    }
  }
  await Promise.all([...dirs].map(async (d) => {
    try {
      for (const f of await readdir(d)) {
        const m = /^m-(\d+)\.json$/.exec(f);
        if (m) {
          const n = Number.parseInt(m[1], 10);
          if (Number.isSafeInteger(n) && n > max) max = n;
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }));
  return { commonDir, minimum: max + 1 };
}

/**
 * m-0211 fix: allocate the message id atomically. Two concurrent posters that
 * both computed the same next id can no longer silently overwrite each other —
 * the exclusive `wx` create makes exactly one win and the loser retries with
 * the next id. Returns the saved message with its final id.
 */
async function saveMessageUnique(msg, root = ROOT, config = CONFIG) {
  const dir = recordPath(root, config.paths.board);
  const { commonDir, minimum } = await boardSequence(root, config);
  await mkdir(dir, { recursive: true });
  let n = minimum;
  for (let attempt = 0; attempt < 500; attempt++) {
    if (commonDir) n = reserveMessageId(commonDir, n);
    const id = `m-${String(n).padStart(4, '0')}`;
    const file = path.join(dir, `${id}.json`);
    try {
      const handle = await open(file, 'wx');
      try {
        await handle.writeFile(JSON.stringify({ ...msg, id }, null, 2) + '\n');
      } finally {
        await handle.close();
      }
      return { ...msg, id };
    } catch (e) {
      if (e && e.code === 'EEXIST') {
        n++;
        continue;
      }
      throw e;
    }
  }
  throw new Error('could not allocate a message id after 500 attempts');
}

/** Post a director status message. Status messages have no lifecycle. */
export async function postStatus(root, config, { change, run, stage, subject, body = '' }) {
  return saveMessageUnique(
    {
      ts: new Date().toISOString(),
      author: 'factory',
      kind: 'status',
      thread: null,
      subject,
      body,
      refs: [],
      to: [],
      ...boardScope({ change, run }),
      stage,
      severity: null,
      owner: null,
      status: 'n/a',
      resolved: false,
      resolvedBy: null,
    },
    root,
    config,
  );
}

// Legacy write (used by resolve/reopen which mutate an existing message).
async function saveMessage(msg) {
  await mkdir(MSG_DIR, { recursive: true });
  const file = recordPath(MSG_DIR, `${msg.id}.json`);
  await writeFile(file, JSON.stringify(msg, null, 2) + '\n');
}

function statusOf(m) {
  if (m.status && STATUSES.includes(m.status)) return m.status;
  if (m.resolved) return 'closed';
  if (LIFECYCLE_KINDS.includes(m.kind)) return 'open';
  return 'n/a';
}

function isActionable(m) {
  return LIFECYCLE_KINDS.includes(m.kind);
}

function resolveThread(msgs, id) {
  const byId = new Map(msgs.map((m) => [m.id, m]));
  let cur = byId.get(id);
  if (!cur) return null;
  const seen = new Set();
  while (cur.thread && byId.has(cur.thread)) {
    if (seen.has(cur.id)) return null;
    seen.add(cur.id);
    cur = byId.get(cur.thread);
  }
  return cur.id;
}

function rootOf(msgs, id) {
  const r = resolveThread(msgs, id);
  return r ? msgs.find((m) => m.id === r) : null;
}

function parseTo(args, subject) {
  const to = new Set(
    args.to && args.to !== true
      ? String(args.to)
          .split(',')
          .map((x) => x.trim().replace(/^@/, ''))
          .filter(Boolean)
      : [],
  );
  const m = /^\s*@([\w-]+):/.exec(subject ?? '');
  if (m) to.add(m[1]);
  return [...to];
}

function addressedTo(m, agent) {
  if ((m.to ?? []).includes(agent)) return true;
  const sm = /^\s*@([\w-]+):/.exec(m.subject ?? '');
  return !!sm && sm[1] === agent;
}

// Scope describes the intended recipient. A reply inherits the root's routing
// even if the director explicitly forwards the thread to a different session.
export function boardScope(args, parent) {
  const { change, run, assignment } = args;
  const fields = { change: change ?? null, run: run ?? null, assignment: assignment ?? null };
  if (parent) {
    for (const key of Object.keys(fields)) {
      if (fields[key] !== null && fields[key] !== parent[key]) throw Error('Cannot reroute a board thread');
      fields[key] = parent[key] ?? null;
    }
  }
  for (const [key, id] of Object.entries(fields)) {
    if (id === null) continue;
    const valid = key === 'change' ? id === 'intake' || validChange(id)
      : key === 'run' ? validRun(id) : typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,119}$/i.test(id);
    if (!valid) throw Error('Invalid --' + key);
  }
  if ((fields.run || fields.assignment) && !fields.change) throw Error('A scoped board request requires --change');
  return fields;
}

function inScope(message, scope) {
  return (!scope.change || message.change === scope.change) &&
    (!scope.run || message.run === scope.run) &&
    (!scope.assignment || message.assignment === scope.assignment);
}

export function threadRows(messages, args) {
  const scope = boardScope(args);
  const agent = args.to && args.to !== true ? String(args.to).replace(/^@/, '') : null;
  const counts = new Map(), open = new Set(), addressed = new Set();
  for (const m of messages) {
    const id = m.thread || m.id;
    if (m.thread) counts.set(id, (counts.get(id) || 0) + 1);
    if (!m.resolved && isActionable(m) && statusOf(m) !== 'closed') open.add(id);
    if (agent && (addressedTo(m, agent) || m.owner === agent)) addressed.add(id);
  }
  return messages
    .filter((m) => !m.thread && inScope(m, scope) && (!args.open || open.has(m.id)) && (!agent || addressed.has(m.id)))
    .map((m) => ({ ...m, status: statusOf(m), replies: counts.get(m.id) || 0, open: open.has(m.id) }));
}

function readBody(args) {
  if (args.stdin) return readFileSync(0, 'utf8');
  if (args['body-file']) {
    return readFileSync(args['body-file'], 'utf8');
  }
  return typeof args.body === 'string' ? args.body : '';
}

function printMessage(m, { full = false } = {}) {
  const icon = KIND_ICON[m.kind] ?? '💬';
  const st = statusOf(m);
  const stBadge = st !== 'n/a' ? `  ${STATUS_ICON[st]}${st}` : '';
  const head = `${icon} ${m.id}  [${m.kind}]${stBadge}  ${m.subject ?? '(no subject)'}  — ${m.author} @ ${m.ts}`;
  console.log(head);
  if (full || !m.body) console.log(m.body || '');
  else console.log(m.body.split('\n').slice(0, 3).join('\n') + (m.body.split('\n').length > 3 ? ' …' : ''));
  if (m.refs?.length) console.log(`   refs: ${m.refs.join(', ')}`);
  const meta = [];
  if (m.change) meta.push(`change=${m.change}`);
  if (m.run) meta.push(`run=${m.run}`);
  if (m.assignment) meta.push(`assignment=${m.assignment}`);
  if (m.stage) meta.push(`stage=${m.stage}`);
  if (m.severity) meta.push(`severity=${m.severity}`);
  if (m.owner) meta.push(`owner=${m.owner}`);
  if (meta.length) console.log(`   ${meta.join('  ')}`);
  if (m.resolved || st === 'closed') console.log(`   ✔ closed${m.resolvedBy ? ` by ${m.resolvedBy}` : ''}`);
  else if (st !== 'n/a')
    console.log(
      `   status: ${st}${m.ackedBy ? ` (acked by ${m.ackedBy})` : ''}${m.verifiedBy ? ` (verified by ${m.verifiedBy})` : ''}`,
    );
  console.log('');
}

export async function main(argv = process.argv.slice(2)) {
  ({ root: ROOT, config: CONFIG } = project(process.cwd()));
  MSG_DIR = recordPath(ROOT, CONFIG.paths.board);
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    console.log(USAGE);
    return;
  }
  const args = parseArgs(rest);
  const msgs = cmd === 'post' && !args.thread ? [] : await loadMessages();

  switch (cmd) {
    case 'post': {
      const kind = args.kind ?? 'message';
      if (!KINDS.includes(kind)) fail(`--kind must be one of ${KINDS.join(', ')}`);
      if (!args.author) fail('--author is required');
      if (!args.subject) fail('--subject is required');
      const parent = args.thread ? rootOf(msgs, args.thread) : null;
      if (args.thread && !parent) fail('unknown thread');
      const msg = {
        ts: new Date().toISOString(),
        author: args.author,
        kind,
        thread: parent?.id ?? null,
        subject: args.subject,
        body: readBody(args),
        refs: args.refs
          ? String(args.refs)
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        to: parseTo(args, args.subject),
        ...boardScope(args, parent),
        stage: args.stage && args.stage !== true ? String(args.stage) : null,
        severity: args.severity && args.severity !== true ? String(args.severity) : null,
        owner: args.owner && args.owner !== true ? String(args.owner) : null,
        status: isActionable({ kind }) ? 'open' : 'n/a',
        resolved: false,
        resolvedBy: null,
      };
      const saved = await saveMessageUnique(msg);
      console.log(`posted ${saved.id}${saved.thread ? ` (reply in thread ${saved.thread})` : ''}`);
      break;
    }
    case 'reply': {
      if (!args.id) fail('--id <root-or-message-id> is required');
      if (!args.author) fail('--author is required');
      const root = rootOf(msgs, args.id);
      if (!root) fail(`unknown message ${args.id}`);
      const msg = {
        ts: new Date().toISOString(),
        author: args.author,
        kind: args.kind ?? 'answer',
        thread: root.id,
        ...boardScope(args, root),
        subject: null,
        body: readBody(args),
        refs: [],
        to: parseTo(args, null),
        status: 'n/a',
        resolved: false,
        resolvedBy: null,
      };
      if (!msg.body) fail('a reply needs --body or --body-file');
      const saved = await saveMessageUnique(msg);
      console.log(`replied ${saved.id} in thread ${root.id}`);
      break;
    }
    case 'list': {
      let out = msgs;
      if (args.kind) out = out.filter((m) => m.kind === args.kind);
      if (args.thread) {
        const root = resolveThread(msgs, args.thread);
        out = out.filter((m) => m.id === root || m.thread === root);
      }
      if (args.status) out = out.filter((m) => statusOf(m) === args.status);
      const scope = boardScope(args);
      out = out.filter((m) => inScope(m, scope));
      if (args.open) out = out.filter((m) => !m.resolved && statusOf(m) !== 'closed' && statusOf(m) !== 'n/a');
      if (args.to && args.to !== true) out = out.filter((m) => addressedTo(m, String(args.to).replace(/^@/, '')));
      const limit = Number.parseInt(args.limit ?? '50', 10);
      out = out.slice(-limit);
      if (args.json) {
        console.log(JSON.stringify(out, null, 2));
        break;
      }
      if (!out.length) console.log('(no messages)');
      for (const m of out) printMessage(m);
      break;
    }
    case 'threads': {
      const out = threadRows(msgs, args);
      if (args.json) {
        console.log(JSON.stringify(out, null, 2));
        break;
      }
      if (!out.length) console.log('(no threads)');
      for (const m of out) {
        printMessage(m);
        console.log(`   ↳ ${m.replies} replies${m.open ? '  · OPEN' : ''}`);
      }
      break;
    }
    case 'show': {
      const id = args._[0];
      if (!id) fail('show needs a message id');
      const m = msgs.find((x) => x.id === id);
      if (!m) fail(`unknown message ${id}`);
      printMessage(m, { full: true });
      const replies = msgs.filter((x) => x.thread === (m.thread ?? m.id));
      for (const r of replies) printMessage(r, { full: true });
      break;
    }
    case 'ack': {
      const id = args._[0];
      if (!id) fail('ack needs a message id');
      const m = msgs.find((x) => x.id === id);
      if (!m) fail(`unknown message ${id}`);
      if (!isActionable(m)) fail(`${m.kind} is not an actionable kind`);
      const by = args.by && args.by !== true ? String(args.by) : null;
      if (!by) fail('ack needs --by <agent>');
      if (statusOf(m) !== 'open') fail(`cannot ack: status is ${statusOf(m)}, expected open`);
      m.status = 'acked';
      m.ackedBy = by;
      m.ackedTs = new Date().toISOString();
      await saveMessage(m);
      console.log(`acked ${m.id} by ${by}`);
      break;
    }
    case 'fix': {
      const id = args._[0];
      if (!id) fail('fix needs a message id');
      const m = msgs.find((x) => x.id === id);
      if (!m) fail(`unknown message ${id}`);
      if (!isActionable(m)) fail(`${m.kind} is not an actionable kind`);
      const by = args.by && args.by !== true ? String(args.by) : null;
      if (!by) fail('fix needs --by <agent>');
      const st = statusOf(m);
      if (!['open', 'acked'].includes(st)) fail(`cannot fix: status is ${st}, expected open or acked`);
      m.status = 'fixed';
      m.fixedBy = by;
      m.fixedTs = new Date().toISOString();
      await saveMessage(m);
      console.log(`fixed ${m.id} by ${by}`);
      break;
    }
    case 'verify': {
      const id = args._[0];
      if (!id) fail('verify needs a message id');
      const m = msgs.find((x) => x.id === id);
      if (!m) fail(`unknown message ${id}`);
      if (!isActionable(m)) fail(`${m.kind} is not an actionable kind`);
      const by = args.by && args.by !== true ? String(args.by) : null;
      if (!by) fail('verify needs --by <agent>');
      if (statusOf(m) !== 'fixed') fail(`cannot verify: status is ${statusOf(m)}, expected fixed`);
      // raiser-closes: only the raiser of the thread verifies.
      const root = rootOf(msgs, id);
      if (root && root.author !== by && by !== 'factory') {
        fail(`raiser-closes: only the raiser (${root.author}) can verify ${m.id} (factory may use close --force)`);
      }
      m.status = 'verified';
      m.verifiedBy = by;
      m.verifiedTs = new Date().toISOString();
      await saveMessage(m);
      console.log(`verified ${m.id} by ${by}`);
      break;
    }
    case 'close': {
      const id = args._[0];
      if (!id) fail('close needs a message id');
      const m = msgs.find((x) => x.id === id);
      if (!m) fail(`unknown message ${id}`);
      const by = args.by && args.by !== true ? String(args.by) : null;
      if (!by) fail('close needs --by <agent>');
      const force = args.force === true || args.force === '';
      if (isActionable(m)) {
        const st = statusOf(m);
        if (!['verified', 'fixed'].includes(st) && !force) {
          fail(`cannot close: status is ${st}, expected verified or fixed (use --force to arbitrate)`);
        }
        if (st !== 'verified' && force) {
          /* factory arbitration may close early */
        }
        // raiser-closes: only the raiser closes, unless factory forces.
        const root = rootOf(msgs, id);
        if (root && root.author !== by && by !== 'factory' && !force) {
          fail(`raiser-closes: only the raiser (${root.author}) can close ${m.id} (factory may use --force)`);
        }
      }
      m.status = 'closed';
      m.resolved = true;
      m.resolvedBy = by;
      m.closedTs = new Date().toISOString();
      await saveMessage(m);
      console.log(`closed ${m.id} by ${by}`);
      break;
    }
    case 'reopen': {
      const id = args._[0];
      if (!id) fail('reopen needs a message id');
      const m = msgs.find((x) => x.id === id);
      if (!m) fail(`unknown message ${id}`);
      if (!isActionable(m)) fail(`${m.kind} is not an actionable kind`);
      m.status = 'open';
      m.resolved = false;
      m.resolvedBy = null;
      delete m.verifiedBy;
      delete m.verifiedTs;
      await saveMessage(m);
      console.log(`reopened ${m.id}`);
      break;
    }
    case 'resolve': {
      // Legacy permissive alias for close (kept so existing agent calls work).
      const id = args._[0];
      if (!id) fail('resolve needs a message id');
      const m = msgs.find((x) => x.id === id);
      if (!m) fail(`unknown message ${id}`);
      m.status = 'closed';
      m.resolved = true;
      m.resolvedBy = args.by && args.by !== true ? String(args.by) : 'factory';
      m.closedTs = new Date().toISOString();
      await saveMessage(m);
      console.log(`resolved ${m.id}`);
      break;
    }
    default:
      fail(`unknown command '${cmd ?? ''}'. Run \`software-factory board help\``);
  }
}

function fail(msg) {
  console.error(`software-factory board: ${msg}`);
  process.exit(1);
}

export { KINDS, statusOf, addressedTo, isActionable };
