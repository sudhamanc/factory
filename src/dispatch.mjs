import { posix } from 'node:path';
import { roleWrites } from './config.mjs';
import { dependencies } from './dashboard/plan.mjs';

// Claims are literal repository paths. Prefixes also cover descendants.
// Case-fold for checkouts on case-insensitive file systems.
function paths(text) {
  const names = text.split(',').map((s) => s.trim().replace(/\/$/, ''));
  for (const name of names) {
    if (
      !/^[a-zA-Z0-9._@+/-]+$/.test(name) ||
      name.split('/').some((s) => !s || s === '.' || s === '..' || /^(?:\.git|\.factory|\.opencode|\.env(?:\..*)?)$/i.test(s))
    )
      throw Error('Expected literal, project-relative write paths');
  }
  return names;
}

const within = (a, b) => a === b || a.startsWith(b + '/');
function overlaps(one, two) {
  if (!one.length || !two.length) return true; // legacy or unknown scope is exclusive
  return one.some((a) => two.some((b) => within(a, b) || within(b, a)));
}
const keys = (list) => list.map((s) => s.toLowerCase());

export function features(tracks, name, { limit = 4, claims = [], archived = new Set(), active = new Set() } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 16) throw Error('Expected --limit 1 through 16');
  const all = tracks.flatMap((t) => t.changes);
  const candidates = name === undefined ? all : tracks.find((t) => t.name === name)?.changes;
  if (name !== undefined && !candidates?.length) throw Error('No features in roadmap');
  dependencies(tracks);
  const ids = new Map(all.map((c) => [c.id, c]));
  const occupied = new Map(claims.map((c) => [c.id, c.resources]));
  const scopes = new Map();
  for (const c of all) {
    try {
      const writes = c.writes && c.writes !== '-' ? paths(c.writes) : [];
      const caps = (c.capabilities || '').split(',').map((s) => s.trim().toLowerCase());
      scopes.set(c.id, writes.length && caps.every((s) => /^[a-z][a-z0-9-]*$/.test(s))
        ? [...keys(writes), ...caps.map((s) => 'cap:' + s)]
        : []);
    } catch {
      c.issue = 'Invalid write scope';
    }
    if (active.has(c.id) || /^(in-progress|blocked|review|integrating)$/i.test(c.status)) {
      if (!occupied.has(c.id)) occupied.set(c.id, scopes.get(c.id) || []);
    }
  }
  for (const id of active) if (!occupied.has(id)) occupied.set(id, []);
  const ready = [], waiting = [], done = [];
  for (const c of candidates) {
    const resources = scopes.get(c.id);
    const pending = c.deps.filter((id) => ids.get(id)?.status !== 'done' || !archived.has(id) || occupied.has(id));
    let reason = c.issue;
    if (!reason && c.deps.some((id) => ids.get(id)?.issue)) reason = 'Invalid prerequisite';
    if (!reason && occupied.has(c.id)) reason = 'Already active or reserved';
    if (!reason && c.status === 'done' && archived.has(c.id)) {
      done.push(c.id);
      continue;
    }
    if (!reason && (archived.has(c.id) || !['planned', 'pending'].includes(c.status))) reason = 'Check roadmap status and archive';
    if (!reason && pending.length) reason = 'Waiting for ' + pending.join(', ');
    if (!reason) {
      const conflict = [...occupied].find(([, scope]) => overlaps(resources, scope));
      if (conflict) reason = 'Shared or unknown scope with ' + conflict[0];
      else if (occupied.size >= limit) reason = 'Capacity reached';
    }
    if (reason) waiting.push({ id: c.id, reason });
    else {
      occupied.set(c.id, resources);
      ready.push({ id: c.id, agent: 'product-analyst', stage: 'requirements', branch: 'change/' + c.id, resources });
    }
  }
  return { ready, waiting, done };
}

// Apply the same literal scope to the entire PR, including both sides of renames.
// A feature owns its own change records, board messages and capability specs.
export function verifyFiles(feature, config, files) {
  const { changes, board, roadmaps } = config.paths;
  const allowed = feature.writes && feature.writes !== '-' ? paths(feature.writes) : null;
  const capabilities = feature.capabilities.split(',').map((item) => item.trim());
  const specs = posix.join(posix.dirname(changes), 'specs');
  for (const file of files) {
    if (file.startsWith(board + '/') && /^m-\d+\.json$/.test(file.slice(board.length + 1))) continue;
    if (within(file, changes)) {
      const parts = file.slice(changes.length + 1).split('/');
      const id = parts[0] === 'archive' ? parts[1]?.replace(/^\d{4}-\d{2}-\d{2}-/, '') : parts[0];
      if (id !== feature.id) throw Error('Diff touches another change');
      continue;
    }
    if (within(file, specs)) {
      if (!capabilities.includes(file.slice(specs.length + 1).split('/')[0])) throw Error('Undeclared capability');
      continue;
    }
    if (within(file, roadmaps) || paths(file).length !== 1 || (allowed && !allowed.some((p) => within(file, p))))
      throw Error('Diff exceeds feature write scope');
  }
}

// Validate the complete plan before selecting a batch. Later stages and checked
// tasks must be safe even when the current batch is full or a group is blocked.
export function validateTasks(text, config, writes, { change, checkPath } = {}) {
  const scope = writes && writes !== '-' ? paths(writes) : null;
  const { changes, board, roadmaps, state, docs } = config.paths;
  const reserved = keys([
    changes, posix.join(posix.dirname(changes), 'specs'), posix.join(docs, 'architecture/brief.md'),
    posix.join(docs, 'requirements'), board, roadmaps, state,
  ]);
  const seen = new Set();
  const groups = [];
  let group, releaseOwner;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^##\s+(\d+)\.\s+(.+)$/.exec(line);
    if (heading) {
      const title = heading[2];
      group = {
        number: heading[1],
        parallel: /\(parallel\)\s*$/i.test(title),
        deploy: /^deploy(?:ment)?\b/i.test(title),
        tasks: [],
      };
      groups.push(group);
    } else if (/^##\s/.test(line)) group = undefined;
    if (!/^\s*[-*]\s+\[[ xX]\]/.test(line)) continue;
    const match = /^- \[([ xX])\] (\d+\.\d+) \[([a-z][a-z0-9-]*)\]\s+(.+)$/.exec(line);
    if (!match || !group || !match[2].startsWith(group.number + '.')) throw Error('Malformed or ungrouped task');
    const [, checked, id, owner, body] = match;
    if (seen.has(id)) throw Error('Duplicate task ' + id);
    seen.add(id);
    let stage = 'build';
    if (group.deploy) {
      if (!config.stages.deploy || owner !== 'devops-engineer') throw Error('Unexpected deployment task ' + id);
      stage = 'deploy';
    } else if (owner === 'test-engineer') stage = 'test';
    else if (owner === 'tech-writer' && config.stages.docs) stage = 'docs';
    else if (owner !== 'devops-engineer' && !Object.hasOwn(config.developers, owner))
      throw Error('Unknown or disabled task owner for ' + id);

    const files = /^\[files: ([^\]]+)\]\s+.+/.exec(body);
    if (!files || !/\bverify:\s*\S/.test(body)) throw Error('Missing files or verification for ' + id);
    const targets = paths(files[1]);
    const globs = roleWrites(config, owner);
    for (const file of targets) {
      checkPath?.(file);
      // Isolated reports belong to one role and change. Never let an overly
      // broad project glob grant access to the coordinator or peer reports.
      const report = stage === 'test' || stage === 'deploy';
      if (change && report && file === posix.join(changes, change, 'factory', stage + '-report.md')) continue;
      if (reserved.some((dir) => within(file.toLowerCase(), dir))) throw Error('Reserved record path for ' + id);
      if (/\.(?:key|pem)$|(?:^|\/)(?:id_rsa|id_ed25519)$/i.test(file)) throw Error('Protected path for ' + id);
      if (!globs.some((glob) => posix.matchesGlob(file, glob))) throw Error('Outside ' + owner + ' scope for ' + id);
      if (scope && !scope.some((s) => within(file, s))) throw Error('Outside feature scope for ' + id);
      if (file.toLowerCase() === 'changelog.md') {
        if (stage !== 'docs' || !scope || releaseOwner) throw Error('Reserve CHANGELOG.md for one integration writer');
        releaseOwner = id;
      }
    }
    group.tasks.push({ id, owner, targets, stage, done: checked !== ' ' });
  }
  if (!seen.size) throw Error('No tasks found');
  return groups;
}

// The first incomplete group is a barrier unless consecutive groups opt into
// parallel execution. Only a single coordinator writes the shared checkboxes.
export function buildTasks(text, config, writes, limit = 4, options) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 16) throw Error('Expected --limit 1 through 16');
  const groups = validateTasks(text, config, writes, options);
  const ready = [], deferred = [];
  let first;
  for (const g of groups) {
    const build = g.tasks.filter((t) => t.stage === 'build' && !t.done);
    if (!build.length) continue;
    first ||= g;
    if (g !== first && !(g.parallel && first.parallel)) break;
    for (const { id, owner, targets } of build) {
      if (ready.length >= limit || ready.some((t) => overlaps(keys(t.targets), keys(targets)))) deferred.push(id);
      else ready.push({ id, owner, targets });
    }
  }
  return { ready, deferred };
}
