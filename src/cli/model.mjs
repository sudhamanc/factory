// One model for every feature. It lives in the project's configuration and is
// set on each director's session, so agent files name no model and the
// specialists use the one their director runs on.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { CONFIG_FILE, MODEL, loadConfig, project } from '../config.mjs';
import { readLink, worktrees, writeLink } from '../coordinator.mjs';
import { reservations } from './dispatch.mjs';

const exec = promisify(execFile);
const USAGE = 'Usage: model [--json] | model list | model set <provider/model[#variant]> [--running | --feature <change>] | model reset <change>';

/** One request to the OpenCode background server. Throws when it is unreachable or refuses. */
export async function opencode(method, path, body = undefined, { timeout = 30000 } = {}) {
  const args = ['api', method, path, ...(body ? ['--data', JSON.stringify(body)] : [])];
  const { stdout } = await exec('opencode', args, { timeout, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim() ? JSON.parse(stdout).data : null;
}

/** `provider/model#variant` as OpenCode's API expects it. The model ID may contain slashes. */
export function modelRef(name) {
  if (!MODEL.test(name)) throw Error('Expected provider/model, optionally with #variant');
  const [path, variant] = name.split('#');
  const at = path.indexOf('/');
  return { providerID: path.slice(0, at), id: path.slice(at + 1), ...(variant && { variant }) };
}
export const modelName = (ref) => (ref?.providerID && ref.id ? `${ref.providerID}/${ref.id}${ref.variant ? '#' + ref.variant : ''}` : null);

const modelsAt = (root) => '/api/model?location%5Bdirectory%5D=' + encodeURIComponent(root);

/** Why OpenCode cannot run this model here, or null. */
export function unavailable(name, models) {
  const ref = modelRef(name);
  const found = (models || []).find((m) => m.providerID === ref.providerID && m.id === ref.id);
  if (!found) return `${name} is not available in OpenCode. Run \`model list\``;
  if (ref.variant && !(found.variants || []).some((v) => v.id === ref.variant))
    return `${ref.providerID}/${ref.id} has no variant ${ref.variant}. Choose one of: ${(found.variants || []).map((v) => v.id).join(', ') || 'none'}`;
  return null;
}

// OpenCode loads a folder's models on first use and lists none or only some
// until then, so a missing model is looked up again before it is refused.
const TRIES = 10, PAUSE = 500;

async function lookup(name, root, api, wait = sleep) {
  let problem = null;
  for (let i = 0; i < TRIES; i++) {
    problem = unavailable(name, await api('get', modelsAt(root)));
    if (!problem) return;
    await wait(PAUSE);
  }
  throw Error(problem);
}

/** The model a feature starts on: its own choice, then the project's. */
export const featureModel = (config, link) => link?.model ?? config.model ?? null;

/** Synchronous check for `launch` and `feature start`, through the caller's runner. */
export function requireModel(name, root, call, wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)) {
  let problem;
  for (let i = 0; i < TRIES; i++) {
    const result = call('api', 'get', modelsAt(root));
    let models;
    try {
      models = result.status === 0 && JSON.parse(result.stdout).data;
    } catch {
      models = null;
    }
    if (!models) throw Error('OpenCode did not list its models. Check that it runs, then try again');
    problem = unavailable(name, models);
    if (!problem) return;
    wait(PAUSE);
  }
  if (problem) throw Error(problem + '. Nothing was started, and no other model was used');
}

/** Ask the model for one short reply. A listed model can still have an expired key. */
async function probe(root, name, api) {
  const { id } = await api('post', '/api/session', { title: 'Factory model check', model: modelRef(name), location: { directory: root } });
  try {
    const reply = await api('post', `/api/session/${id}/generate`, { prompt: 'Reply with the word ready.' }, { timeout: 120000 });
    if (!JSON.stringify(reply ?? '').match(/\w/)) throw Error('empty reply');
  } catch (e) {
    const text = String(e.stdout || e.stderr || e.message).replace(/\s+/g, ' ').trim().slice(0, 200);
    throw Error(`${name} did not answer: ${text}. The setting is unchanged`, { cause: e });
  } finally {
    // This session was created above and holds only the check.
    await api('delete', '/api/session/' + id).catch(() => {});
  }
}

/** Change one key and leave the rest of a hand-formatted file alone. */
export function writeModel(root, name) {
  const file = join(root, CONFIG_FILE);
  const text = readFileSync(file, 'utf8');
  const before = JSON.parse(text), wanted = { ...before, model: name };
  const value = JSON.stringify(name);
  const next = Object.hasOwn(before, 'model')
    ? text.replace(/^(\s*"model"\s*:\s*)(?:"[^"]*"|null)/m, (_, key) => key + value)
    : text.replace(/^\s*\{(\r?\n)(\s*)/, (_, eol, indent) => `{${eol}${indent}"model": ${value},${eol}${indent}`);
  let same = false;
  try {
    same = isDeepStrictEqual(JSON.parse(next), wanted);
  } catch {
    /* rewritten below */
  }
  writeFileSync(file, same ? next : JSON.stringify(wanted, null, 2) + '\n');
}

function features(root, config) {
  const trees = existsSync(join(root, '.git')) ? worktrees(root) : [];
  return reservations(root, config.paths).flatMap(({ id }) => {
    const checkout = trees.find((tree) => tree.branch === 'change/' + id)?.path;
    if (!checkout || checkout === root) return [{ id }];
    const local = loadConfig(checkout);
    return [{ id, checkout, local, link: readLink(checkout, local) }];
  });
}

export async function status(root, config, api = opencode) {
  const list = [];
  for (const { id, link } of features(root, config)) {
    const session = link?.session && (await api('get', '/api/session/' + link.session).catch(() => null));
    list.push({ id, current: modelName(session?.model), override: link?.model ?? null });
  }
  return { model: config.model ?? null, features: list };
}

/** Save the project's model, or one feature's. Never touches a running agent. */
export async function setModel(root, config, name, { running = false, feature = undefined, api = opencode, wait = undefined } = {}) {
  await lookup(name, root, api, wait);
  const known = features(root, config);
  const one = feature && known.find((f) => f.id === feature);
  if (feature && !one?.link) throw Error(`${feature} has no feature session. Start it first`);
  await probe(root, name, api);
  if (one) writeLink(one.checkout, one.local, { ...one.link, model: name });
  else writeModel(root, name);
  const switched = [], failed = [];
  for (const f of one ? [one] : running ? known : []) {
    // A feature with its own model keeps it when the project's changes.
    if (!f.link?.session || (!one && f.link.model)) continue;
    await api('post', `/api/session/${f.link.session}/model`, { model: modelRef(name) })
      .then(() => switched.push(f.id), () => failed.push(f.id));
  }
  return { model: name, ...(one ? { feature } : {}), switched, ...(failed.length && { failed }) };
}

/** Drop a feature's own model, so it follows the project again. */
export async function resetModel(root, config, change, api = opencode) {
  const found = features(root, config).find((f) => f.id === change);
  if (!found?.link) throw Error(`${change} has no feature session`);
  const { model, ...link } = found.link;
  if (!model) throw Error(`${change} has no model of its own`);
  if (config.model && link.session) await api('post', `/api/session/${link.session}/model`, { model: modelRef(config.model) });
  writeLink(found.checkout, found.local, link);
  return { feature: change, model: config.model ?? null };
}

/**
 * The model an assignment runs on: the role's own, or the director's current
 * one. Best effort: a log entry without a model is better than no dispatch.
 */
export function assignedModel(config, link, agent, read = undefined) {
  const own = (config.developers[agent] || config.roles[agent])?.model;
  if (own) return own;
  if (!link?.session) return undefined;
  read ??= (path) => execFileSync('opencode', ['api', 'get', path], { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    return modelName(JSON.parse(read('/api/session/' + link.session)).data.model) ?? undefined;
  } catch {
    return undefined;
  }
}

export async function main([op, name, ...args]) {
  const { root, config } = project();
  if (readLink(root, config)) throw Error('Run `model` in the coordinator checkout');
  if (op === undefined || (op === '--json' && name === undefined)) {
    const view = await status(root, config);
    if (op) return console.log(JSON.stringify(view, null, 2));
    console.log(`Project: ${view.model ?? "not set (OpenCode's default)"}`);
    for (const f of view.features) console.log(`  ${f.id}  ${f.current ?? 'no session'}${f.override ? '  (its own)' : ''}`);
    return;
  }
  if (op === 'list' && name === undefined) {
    let models = [];
    for (let i = 0; i < TRIES && !models?.length; i++) {
      if (i) await sleep(PAUSE);
      models = await opencode('get', modelsAt(root));
    }
    for (const m of models || []) {
      const variants = (m.variants || []).map((v) => v.id);
      console.log(`${m.providerID}/${m.id}${variants.length ? `  #${variants.join(' #')}` : ''}`);
    }
    return;
  }
  if (op === 'reset' && name && !args.length) return console.log(JSON.stringify(await resetModel(root, config, name)));
  const options = {};
  if (args[0] === '--running' && args.length === 1) options.running = true;
  else if (args[0] === '--feature' && args[1] && args.length === 2) options.feature = args[1];
  else if (args.length) throw Error(USAGE);
  if (op !== 'set' || !name) throw Error(USAGE);
  const result = await setModel(root, config, name, options);
  console.log(JSON.stringify(result));
  if (!options.feature) console.log(`Commit ${CONFIG_FILE} before you start the next feature.`);
  if (result.failed) process.exitCode = 1;
}
