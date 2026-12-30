import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS, roleWrites, validate } from '../src/config.mjs';
import { render } from '../src/render.mjs';

const configured = () => {
  const config = structuredClone(DEFAULTS);
  config.stages.deploy = true;
  config.deployment = {
    target: 'staging',
    deploy: 'fixture publish --target staging',
    teardown: 'fixture teardown --target=staging',
  };
  return config;
};
const files = (config, change) => render(import.meta.dirname, config, { change });
const prompt = (agents, role) => agents.get('agents/' + role + '.md');

// Read generated rules, using OpenCode's whole-string, last-match semantics.
// This test harness only evaluates data. It never executes a project command.
function effect(agents, role, action, resource) {
  const header = prompt(agents, role).split('\n---\n')[0];
  const rules = header.matchAll(/  - action: (.*)\n    resource: (.*)\n    effect: (\w+)/g);
  let decision;
  for (const [, verb, path, result] of rules) {
    if (JSON.parse(verb) !== action) continue;
    const pattern = JSON.parse(path);
    const escaped = pattern.split('*').map((s) => s.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&')).join('.*');
    if (new RegExp('^' + escaped + '$').test(resource) ||
        (action === 'shell' && pattern === resource + ' *')) decision = result;
  }
  return decision;
}

test('deployment is off by default and requires two exact, distinct target-bound commands', () => {
  for (const override of [
    undefined,
    { target: 'staging' },
    { ...configured().deployment, deploy: 'fixture publish production' },
    { ...configured().deployment, teardown: 'fixture teardown *' },
    { ...configured().deployment, teardown: 'fixture teardown ; echo staging' },
    { ...configured().deployment, teardown: configured().deployment.deploy },
  ]) {
    assert.throws(() => files({ ...configured(), deployment: override }), /deployment/);
  }
  const cfg = configured();
  const agents = files(cfg, 'add-export');
  const ops = 'devops-engineer';
  for (const command of [cfg.deployment.deploy, cfg.deployment.teardown]) {
    assert.ok(prompt(agents, ops).includes(command));
    assert.equal(effect(agents, ops, 'shell', command), command === cfg.deployment.deploy ? 'allow' : 'ask');
    assert.equal(effect(files({ ...cfg, autoApprove: false }, 'add-export'), ops, 'shell', command), 'ask');
    assert.equal(effect(agents, 'backend-developer', 'shell', command), 'deny');
    assert.equal(effect(agents, ops, 'shell', command.replace('staging', 'production')), 'deny');
    assert.equal(effect(agents, ops, 'shell', command + ' --force'), 'deny');
  }
  cfg.stages.deploy = false;
  const disabled = files(cfg, 'add-export');
  assert.equal(effect(disabled, ops, 'shell', cfg.deployment.deploy), 'deny');
  assert.doesNotMatch(prompt(disabled, ops), /## Mode .deploy./);
});

test('with automatic approval the final report keeps the deployment and does not ask about it', () => {
  const report = (config) => prompt(files(config), 'factory').split('## Final report')[1].split('\n## ')[0];
  const automatic = report(configured());
  assert.match(automatic, /Keep what was deployed\. Report its cost and cleanup command/);
  assert.doesNotMatch(automatic, /ask whether/);
  assert.doesNotMatch(prompt(files(configured()), 'factory'), /cleanup question/);
  assert.match(report({ ...configured(), autoApprove: false }), /ask whether to \*\*keep\*\*/);
  assert.doesNotMatch(report(DEFAULTS), /deployed/);
});

test('integration runs without prompts while deletions and gate bypasses are refused', () => {
  const agents = files(DEFAULTS, 'add-export');
  const manual = files({ ...DEFAULTS, autoApprove: false }, 'add-export');
  for (const command of ['git commit -m "Add export"', 'git push', 'git push -u origin change/add-export', 'git merge main', 'git rebase main',
    'git worktree add ../x', 'gh pr create --title "Let users delete drafts"', 'gh pr merge 7 --squash --match-head-commit abc']) {
    assert.equal(effect(agents, 'factory', 'shell', command), 'allow', command);
    assert.equal(effect(manual, 'factory', 'shell', command), 'ask', command);
    assert.equal(effect(agents, 'backend-developer', 'shell', command), 'deny', command);
  }
  for (const command of ['rm notes.md', 'rm -rf build', '/bin/rm -r x', 'rmdir x', 'unlink x', 'find . -name x -delete', 'find . -exec rm {} +', 'ls | xargs rm',
    'xargs -0 rm -f', 'git clean -fd', 'git rm x', 'git reset --hard HEAD~1', 'git -C ../x clean -fd', 'git branch -D old', 'git branch --delete old', 'git tag -d v1',
    'git stash drop', 'git worktree remove ../x', 'git push --force', 'git push -f origin main', 'git push origin main --force-with-lease', 'git push -fu origin x',
    'git push origin --delete x', 'git push origin :x', 'git push origin +main', 'git push --mirror', 'git -C ../x push --force', 'gh repo delete a/b --yes',
    'gh release delete v1', 'gh api -X DELETE repos/a/b', 'gh pr merge 7 --squash --delete-branch', 'gh pr merge 7 -d', 'gh pr merge 7 --admin'].filter((c) => !c.includes('|')))
    for (const role of ['factory', 'backend-developer', 'devops-engineer']) assert.equal(effect(agents, role, 'shell', command), 'deny', role + ': ' + command);
  // Names that merely contain a flag's letters stay usable.
  for (const command of ['git branch add-dashboard', 'git push origin change/add-force-field', 'npm run format', 'git tag v1-draft'])
    assert.notEqual(effect(agents, 'factory', 'shell', command), 'deny', command);
  assert.doesNotMatch(prompt(agents, 'factory'), /Require explicit approval for commits/);
  assert.match(prompt(manual, 'factory'), /Require explicit approval for commits/);
  assert.throws(() => validate({ ...DEFAULTS, autoApprove: 'yes' }), /autoApprove/);
});

test('only the assigned specialist can edit each report, including under broad product globs', () => {
  const cfg = configured();
  cfg.developers['frontend-developer'].writes = ['**'];
  const owners = {
    'review-code.md': 'code-reviewer',
    'review-security.md': 'security-reviewer',
    'threat-model.md': 'security-reviewer',
    'test-report.md': 'test-engineer',
    'deploy-report.md': 'devops-engineer',
    'log.md': null,
  };
  const agents = files(cfg, 'add-export');
  const roles = [...agents.keys()].filter((f) => f.startsWith('agents/')).map((f) => f.slice(7, -3));
  for (const [report, owner] of Object.entries(owners)) {
    for (const role of roles) {
      const local = 'openspec/changes/add-export/factory/' + report;
      assert.equal(effect(agents, role, 'edit', local), role === owner ? 'allow' : 'deny', role + ' / ' + report);
      assert.equal(effect(agents, role, 'edit', local.replace('add-export', 'add-login')), 'deny');
    }
  }
  for (const file of ['.factory/config.json', '.opencode/agents/factory.md', 'src/.env', '.git/config'])
    assert.equal(effect(agents, 'frontend-developer', 'edit', file), 'deny');
  for (const command of ['gate start', 'sync', 'log --change add-export', 'handoff accept', 'evidence write', 'assign add-export build frontend-developer 1.1', 'feature start add-export',
    'dispatch launch --limit 4 --claim', 'dispatch launch --release fake'])
    assert.equal(effect(agents, 'frontend-developer', 'shell', 'software-factory ' + command), 'deny', command);
  assert.equal(effect(agents, 'code-reviewer', 'shell', 'software-factory evidence digest add-export'), 'allow');
  assert.equal(effect(agents, 'code-reviewer', 'shell', 'software-factory evidence write'), 'deny');
  assert.notEqual(effect(agents, 'product-analyst', 'shell', 'software-factory dispatch launch'), 'deny');
});

test('neutral prompts reserve intake documents and scoped prompts require valid change IDs', () => {
  const neutral = files(DEFAULTS);
  assert.equal(effect(neutral, 'product-analyst', 'edit', 'docs/roadmap/launch.md'), 'allow');
  assert.equal(effect(neutral, 'solution-architect', 'edit', 'docs/architecture/brief.md'), 'allow');
  assert.equal(effect(neutral, 'code-reviewer', 'edit', 'openspec/changes/add-test/factory/review-code.md'), 'deny');
  for (const id of ['*', '../../escape', 'intake', 'archive', 'a'.repeat(81)]) assert.throws(() => files(DEFAULTS, id));
  const scoped = files(DEFAULTS, 'a'.repeat(80));
  assert.equal(effect(scoped, 'solution-architect', 'edit', 'docs/architecture/brief.md'), 'deny');
  assert.equal(effect(scoped, 'product-analyst', 'edit', 'docs/roadmap/launch.md'), 'deny');
});

test('rendering neutral prompts after a feature restores the original permissions and routing', () => {
  const before = files(DEFAULTS);
  const scoped = files(DEFAULTS, 'add-export');
  const report = 'openspec/changes/add-export/factory/review-code.md';
  assert.equal(effect(scoped, 'code-reviewer', 'edit', report), 'allow');
  for (const role of ['product-analyst', 'solution-architect', 'technical-designer'])
    assert.match(prompt(scoped, role), /next: factory/);
  const restored = files(DEFAULTS);
  assert.deepEqual(restored, before);
  assert.equal(effect(restored, 'code-reviewer', 'edit', report), 'deny');
});

test('the validator cannot author specifications, delegate, edit profiles or submit lessons', () => {
  const cfg = structuredClone(DEFAULTS);
  const role = 'spec-validator';
  const scoped = files(cfg, 'add-export');
  assert.equal(effect(scoped, 'factory', 'subagent', role), 'allow');
  assert.equal(effect(scoped, role, 'subagent', 'product-analyst'), 'deny');
  for (const file of ['src/main.js', 'docs/requirements.md', 'openspec/changes/add-export/proposal.md'])
    assert.equal(effect(scoped, role, 'edit', file), 'deny');
  assert.equal(effect(scoped, role, 'shell', 'software-factory validation digest add-export docs/requirements.md'), 'allow');
  for (const cmd of ['npm test', 'software-factory validation digest other README.md', 'software-factory lessons save'])
    assert.equal(effect(scoped, role, 'shell', cmd), 'deny');
  assert.equal(effect(scoped, 'factory', 'shell', 'software-factory lessons list'), 'deny');
  assert.equal(effect(scoped, 'factory', 'shell', 'software-factory lessons save'), 'allow');
  assert.equal(effect(scoped, 'factory', 'shell', 'software-factory feature start add-export'), 'deny');
  assert.equal(effect(scoped, 'backend-developer', 'shell', 'software-factory lessons save'), 'deny');
  assert.equal([...files(cfg).keys()].filter(f => f.startsWith('agents/')).length, 14);
  assert.match(prompt(scoped, role), /counterexample/);
  assert.match(prompt(scoped, 'factory'), /validation check/);
  assert.match(prompt(scoped, 'test-engineer'), /validationRun/);
  assert.equal(effect(scoped, 'test-engineer', 'shell', 'software-factory validation check add-export'), 'allow');
  assert.equal(effect(scoped, 'test-engineer', 'shell', 'software-factory validation check other'), 'deny');
  cfg.roles[role].writes = ['**'];
  assert.throws(() => validate(cfg), /read-only/);
});

test('developer metadata has safe scalar encoding, field validation and reserved IDs', () => {
  const cfg = structuredClone(DEFAULTS);
  const d = cfg.developers['backend-developer'];
  d.description = 'API: "formats" # not a YAML comment';
  d.color = '#abcdef';
  const body = prompt(files(cfg), 'backend-developer');
  assert.equal(JSON.parse(/^description: (.*)$/m.exec(body)[1]), d.description);
  assert.equal(JSON.parse(/^color: (.*)$/m.exec(body)[1]), d.color);
  for (const invalid of [
    { writes: ['../src'] }, { writes: [7] }, { skills: 'oops' }, { checks: [false] },
    { color: 'red' }, { title: 5 }, { description: 'test\nmode: primary' },
  ]) assert.throws(() => validate({ ...cfg, developers: { engineer: { ...d, ...invalid } } }));
  for (const id of ['explore', 'build', 'plan', 'general', 'summary', 'factory', 'tech-writer', 'constructor'])
    assert.throws(() => validate({ ...cfg, developers: { [id]: d } }), /reserved/);
});

test('custom CLI names receive equivalent shell protections and path patterns fail closed', () => {
  const config = structuredClone(DEFAULTS);
  config.cli = 'npx software-factory';
  const agents = files(config);
  for (const name of ['software-factory', config.cli]) {
    for (const operation of ['sync', 'init', 'sync --change add-test', 'handoff start', 'gate complete'])
      assert.equal(effect(agents, 'product-analyst', 'shell', name + ' ' + operation), 'deny');
  }
  assert.throws(() => validate({ ...config, cli: 'factory; extra' }), /cli/);
  for (const path of ['../docs', '*', '/tmp', 'docs; extra'])
    assert.throws(() => validate({ ...config, paths: { ...config.paths, docs: path } }), /paths.docs/);
});

test('custom paths move default write permissions and preserve explicit overrides', () => {
  const cfg = structuredClone(DEFAULTS);
  Object.assign(cfg.paths, { docs: 'manual', contracts: 'interfaces', tests: 'qa' });
  const agents = files(cfg, 'add-export');
  assert.equal(effect(agents, 'technical-designer', 'edit', 'interfaces/orders.json'), 'allow');
  assert.equal(effect(agents, 'technical-designer', 'edit', 'contracts/orders.json'), 'deny');
  assert.equal(effect(agents, 'solution-architect', 'edit', 'manual/adr/first.md'), 'allow');
  assert.equal(effect(agents, 'test-engineer', 'edit', 'qa/coverage.js'), 'allow');
  cfg.roles['tech-writer'].writes = ['handbook/**'];
  assert.deepEqual(roleWrites(cfg, 'tech-writer'), ['handbook/**']);
});

test('the coordinator plans and starts work but cannot build, approve, merge or deploy it', () => {
  const agents = files(configured());
  const lead = 'coordinator';
  const shell = (command) => effect(agents, lead, 'shell', 'software-factory ' + command);
  assert.equal(effect(agents, lead, 'edit', 'docs/roadmap/launch.md'), 'allow');
  for (const file of ['src/main.js', 'docs/requirements/x.md', 'openspec/changes/add-x/proposal.md', 'openspec/specs/x/spec.md', '.factory/config.json', '.opencode/agents/factory.md'])
    assert.equal(effect(agents, lead, 'edit', file), 'deny', file);
  for (const agent of ['explore', 'product-analyst', 'solution-architect']) assert.equal(effect(agents, lead, 'subagent', agent), 'allow');
  for (const agent of ['backend-developer', 'code-reviewer', 'spec-validator', 'factory']) assert.equal(effect(agents, lead, 'subagent', agent), 'deny');
  for (const command of ['assign add-x build backend-developer 1.1', 'feature start add-x', 'validation accept add-x', 'intake confirm docs/requirements/x.md', 'log --change add-x',
    'sync', 'sync --change add-x', 'evidence check add-x', 'supervise', 'supervise --interval 5', 'dispatch launch --verify add-x abc', 'lessons list'])
    assert.equal(shell(command), 'deny', command);
  // These start, stop or re-model features, so the person beside it decides.
  for (const command of ['launch launch --background', 'supervise --background', 'supervise --continue launch --background', 'supervise --stop', 'model set a/b', 'model reset add-x', 'park add-x'])
    assert.equal(shell(command), 'ask', command);
  for (const command of ['model --json', 'model list', 'supervise --once', 'supervise --once --json', 'dispatch launch --check', 'assign intake scope product-analyst', 'park --list', 'handoff x --record'])
    assert.notEqual(shell(command) ?? 'allow', 'ask', command);
  for (const command of ['git merge x', 'git rebase main', 'git worktree add ../x', 'gh pr create', 'gh pr merge 7', 'git push --force', configured().deployment.deploy, configured().deployment.teardown])
    assert.equal(effect(agents, lead, 'shell', command), 'deny', command);
  assert.equal(effect(agents, lead, 'shell', 'git commit -m "Plan"'), 'allow');
  assert.equal(effect(files({ ...DEFAULTS, autoApprove: false }), lead, 'shell', 'git push'), 'ask');
  // The director no longer plans, and no other agent starts features or picks the model.
  assert.equal(effect(agents, 'factory', 'edit', 'docs/roadmap/launch.md'), 'deny');
  for (const role of ['factory', 'backend-developer'])
    for (const command of ['launch launch', 'model set a/b', 'supervise --background', 'dispatch launch --claim'])
      assert.equal(effect(agents, role, 'shell', 'software-factory ' + command), 'deny', role + ' ' + command);
});

test('unattended agents are refused outside folders at once, except where OpenCode saves output', () => {
  const agents = files({ ...DEFAULTS, externalDirectories: ['/srv/shared', '~/data/**'] }, 'add-export');
  const outside = (role, path, set = agents) => effect(set, role, 'external_directory', path);
  for (const role of ['factory', 'backend-developer', 'test-engineer', 'spec-validator']) {
    assert.equal(outside(role, '/Users/a/project-worktrees/*'), 'deny');
    for (const path of ['/Users/a/.local/share/opencode/shell/ab/x.out', '/Users/a/.local/share/opencode/tool-output/x', '/private/var/folders/x/T/opencode/y', '/srv/shared/a', '~/data/x'])
      assert.equal(outside(role, path), 'allow', path);
  }
  // A person can answer the coordinator, and asked for every prompt without autoApprove.
  assert.equal(outside('coordinator', '/etc/x'), undefined);
  assert.equal(outside('factory', '/etc/x', files({ ...DEFAULTS, autoApprove: false })), undefined);
  for (const bad of [['/'], ['*'], ['../x'], ['~/'], 'x']) assert.throws(() => validate({ ...DEFAULTS, externalDirectories: bad }), /externalDirectories/, String(bad));
  for (const role of ['factory', 'backend-developer', 'coordinator']) assert.match(prompt(agents, role), /Never use `cd \.\.`/);
});
