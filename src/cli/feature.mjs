// Prepare one reserved feature and open its own director. OpenCode subagents
// always run in their parent session's directory, so parallel features need one
// session per worktree. A person runs this in a terminal per feature.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, posix, resolve, sep } from 'node:path';
import { CONFIG_FILE, loadConfig, project } from '../config.mjs';
import { readLink, worktrees, writeLink } from '../coordinator.mjs';
import { rows } from '../dashboard/plan.mjs';
import { validChange } from '../identity.mjs';
import { requiredSkills, skillDirs, standards } from '../standards.mjs';
import { reservations } from './dispatch.mjs';
import { featureModel, modelRef, requireModel } from './model.mjs';
import { parkedChanges } from './park.mjs';
import { recordPath } from './records.mjs';
import { sync } from './setup.mjs';

const USAGE = 'Usage: feature start <change> [--path <dir>] [--session <id>] [--checkpoint plan] [--no-open]';
const git = (root, ...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] });

// The worktree starts from HEAD, so anything the feature session needs must be committed.
export function checkBase(root, config, claim) {
  const { docs, roadmaps } = config.paths;
  const needed = [CONFIG_FILE, '.factory/.gitignore', '.factory/roles', '.opencode/agents', '.opencode/commands', '.opencode/skills',
    '.agents/skills/openspec*', '.claude/skills/openspec*', 'AGENTS.md', 'README.md', posix.join(docs, 'architecture/brief.md')];
  const changed = git(root, 'status', '--porcelain', '-z', '--untracked-files=all', '--no-renames', '--', ...needed)
    .split('\0').filter(Boolean).map((line) => line.slice(3));
  if (changed.length) throw Error('Commit these files before starting a feature: ' + changed.slice(0, 10).join(', '));
  // `git status` hides ignored files, so look for the required skills in the commit itself.
  const committed = new Set(git(root, 'ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', ...skillDirs).split('\0'));
  const absent = requiredSkills(config).filter((name) => !skillDirs.some((dir) => committed.has(`${dir}/skills/${name}/SKILL.md`)));
  if (absent.length)
    throw Error(`The last commit lacks these skills: ${absent.join(', ')}. Check that Git does not ignore them, then commit them`);
  let text;
  try {
    text = git(root, 'show', `HEAD:${posix.join(roadmaps, claim.track + '.md')}`);
  } catch {
    throw Error(`Commit the roadmap ${claim.track} before starting a feature`);
  }
  if (!rows(text, claim.track).some((row) => row.id === claim.id)) throw Error(`Commit the roadmap row for ${claim.id} first`);
}

/** Create or reuse the worktree for a reserved change and link it to the coordinator. */
export function prepareFeature(root, config, change, /** @type {{ path?: string, checkpoint?: string }} */ { path, checkpoint } = {}) {
  if (!validChange(change)) throw Error(USAGE);
  if (!existsSync(join(root, '.git'))) throw Error('Feature sessions need a Git repository');
  if (readLink(root, config)) throw Error('Run `feature start` in the coordinator checkout');
  const claim = reservations(root, config.paths).find((c) => c.id === change);
  if (!claim) throw Error(`${change} is not reserved. Run \`dispatch <roadmap> --claim\` first`);

  if (parkedChanges(root, config.paths).has(change)) throw Error(`${change} is parked. Run \`park --resume ${change}\` first`);

  const branch = 'change/' + change;
  const trees = worktrees(root);
  let checkout = trees.find((tree) => tree.branch === branch)?.path;
  const created = !checkout;
  if (checkout === root) throw Error('The coordinator is on the feature branch. Switch it to the integration branch');
  if (checkout && path && resolve(root, path) !== checkout) throw Error(`${branch} is already checked out at ${checkout}`);
  if (!checkout) {
    checkBase(root, config, claim);
    checkout = path ? resolve(root, path) : join(dirname(root), basename(root) + '-worktrees', change);
    if (trees.some((tree) => checkout === tree.path || checkout.startsWith(tree.path + sep)))
      throw Error('Choose a path outside every existing checkout');
    if (existsSync(checkout)) throw Error(`${checkout} already exists`);
    if (git(root, 'branch', '--list', branch).trim())
      throw Error(`Branch ${branch} exists without a checkout. Inspect it, then run \`git worktree add <path> ${branch}\``);
    git(root, 'worktree', 'add', '-b', branch, checkout, 'HEAD');
    checkout = worktrees(root).find((tree) => tree.branch === branch).path;
  }
  const local = loadConfig(checkout);
  // Git does not keep an empty changes directory.
  mkdirSync(recordPath(checkout, local.paths.changes), { recursive: true });
  const { conflicts } = sync(checkout, { change });
  if (conflicts.length) throw Error('Hand-written files block the feature prompts: ' + conflicts.join(', '));
  const missing = standards(checkout, local).filter((c) => !c.pass);
  if (missing.length) throw Error(`Standards missing in ${checkout}: ` + missing.map((c) => c.name).join(', '));
  const link = { ...readLink(checkout, local), root, ...(checkpoint && { checkpoint }) };
  writeLink(checkout, local, link);
  return { change, branch, checkout, created, session: link.session ?? null };
}

const PAUSE = 'The human asked for `--checkpoint plan`: pause for their approval after Stage 6, before any build work.';
const PROMPT = (change, checkpoint) =>
  `You are the director of the feature session for ${change}. Follow "Feature session" in your instructions. ` +
  'Start at the first stage whose gate is not met, or at Stage 2 for a new feature.' +
  (checkpoint ? ' ' + PAUSE : '');

/** Director sessions already in this checkout, including any opened without `feature start`. */
export const directors = (sessions, checkout) =>
  (sessions || []).filter((s) => s.agent === 'factory' && !s.parentID && s.location?.directory === checkout).map((s) => s.id);
export const sessionList = (checkout) => '/api/session?limit=100&directory=' + encodeURIComponent(checkout);

/** Start the feature's director without a terminal, reusing its session so one feature never gets two. */
export function startDirector(root, { change, checkout, session }, run = spawnSync) {
  const config = loadConfig(checkout);
  const link = readLink(checkout, config);
  const save = (fields) => writeLink(checkout, config, { ...link, root, session, ...fields });
  const call = (...args) => run('opencode', args, { cwd: checkout, encoding: 'utf8', timeout: 60000 });
  let known = session && call('api', 'get', '/api/session/' + session).status === 0;
  if (!known) {
    // A second director would repeat work, so adopt one that is already here.
    const listed = call('api', 'get', sessionList(checkout));
    const found = listed.status === 0 ? directors(JSON.parse(listed.stdout).data, checkout) : [];
    if (found.length > 1)
      throw Error(`${change} has several director sessions: ${found.join(', ')}. Choose one with \`feature start ${change} --session <id>\``);
    if (found.length) {
      [session] = found;
      known = true;
      save();
    }
  }
  // `told` names the session that knows about the checkpoint, so it hears of it once.
  if (known && link?.checkpoint && link.told !== session) {
    const text = `${PAUSE} If the build has already started, tell them instead of pausing.`;
    if (call('api', 'post', `/api/session/${session}/prompt`, '--data', JSON.stringify({ text })).status !== 0)
      throw Error(`Could not pass \`--checkpoint plan\` to the open director of ${change}. Run this again`);
    save({ told: session });
  }
  if (!known) {
    // Create the session and send its first message through the server. A new
    // terminal can submit --prompt before the project's agents have loaded,
    // and would then start the default agent instead of the director.
    // An unavailable model stops here. A fallback would change cost and quality unseen.
    const model = featureModel(loadConfig(root), link);
    if (model) requireModel(model, checkout, call);
    const post = (path, data) => call('api', 'post', path, '--data', JSON.stringify(data));
    const result = post('/api/session', {
      agent: 'factory', title: `${change}: feature director`, location: { directory: checkout }, ...(model && { model: modelRef(model) }),
    });
    let failed = result.status !== 0;
    try {
      session = JSON.parse(result.stdout).data.id;
    } catch {
      failed = true;
    }
    failed ||= !/^ses_\w+$/.test(session) || post(`/api/session/${session}/prompt`, { text: PROMPT(change, link?.checkpoint) }).status !== 0;
    if (failed)
      throw Error(`OpenCode could not start a session. The worktree is ready at ${checkout}. Check \`opencode --version\` (2.x) and run this again`);
    save(link?.checkpoint && { told: session });
  }
  return { session, resumed: Boolean(known) };
}

/** Start the director if needed and show it in this terminal. */
export function openFeature(root, feature, run = spawnSync) {
  const { checkout } = feature;
  const { session, resumed } = startDirector(root, feature, run);
  const { status, error } = run('opencode', [checkout, '--session', session], { cwd: checkout, stdio: 'inherit' });
  if (error) throw error;
  return { session, resumed, status };
}

export function main([op, change, ...args]) {
  const options = {};
  while (args.length) {
    const key = args.shift();
    if (key === '--no-open') options.noOpen = true;
    else if (key === '--session' && /^ses_\w+$/.test(args[0])) options.session = args.shift();
    else if (key === '--checkpoint' && args[0] === 'plan') options.checkpoint = args.shift();
    else if (key === '--path' && args[0] && !args[0].startsWith('-')) options.path = args.shift();
    else throw Error(USAGE);
  }
  if (op !== 'start' || !change) throw Error(USAGE);
  const { root, config } = project();
  const feature = prepareFeature(root, config, change, options);
  if (options.session) {
    feature.session = options.session;
    const local = loadConfig(feature.checkout);
    writeLink(feature.checkout, local, { ...readLink(feature.checkout, local), session: options.session });
  }
  console.log(`${feature.created ? 'Created' : 'Using'} ${feature.checkout} on ${feature.branch}`);
  if (options.noOpen || !process.stdin.isTTY || !process.stdout.isTTY) {
    console.log(`Open its director from a terminal: software-factory feature start ${change}`);
    return;
  }
  process.exitCode = openFeature(root, feature).status ?? 1;
}
