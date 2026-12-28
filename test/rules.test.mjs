import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { doctor, init } from '../src/cli/setup.mjs';
import { requiresDeploy } from '../src/rules.mjs';

test('plain requirements to deploy are recognized', () => {
  for (const rule of [
    'Every feature must be deployed to dev.',
    'Always deploy to dev after a merge.',
    'Each change has to be automatically deployed to the dev environment before review.',
    'Deployment to dev is mandatory for every feature.',
    'Definition of done requires a successful dev deployment.',
    'A feature is not done until it is deployed to dev and smoke tests pass.',
    'Mark a change complete only after it has been deployed to staging.',
    '- **Deploy every feature to dev** once it is merged.',
    'Every feature is automatically deployed to dev before it is done.', 'Deploy to dev after each merge.',
    'Agents must\ndeploy each merged change to dev.',
  ]) assert.equal(requiresDeploy(rule).length, 1, rule);
});

test('bans, conditions and rules about how to deploy are left alone', () => {
  for (const rule of [
    'Automated deployment stays disabled until maintainers approve exact dev deployment.',
    'Agents must not deploy.', 'No feature is deployed by agents.', 'Every service is deployed with CDK.', 'Never deploy to production.', 'Do not deploy without approval.', 'You must never deploy on Fridays.',
    'Deployments must use CDK.', 'Services must be deployed with CDK.', 'Production requires deployment approval.',
    'Tests must pass before you deploy.', 'Secrets must be rotated when deployed.', 'Maintainers must deploy by hand.',
    'Deployment approval is required.', 'Deploy scripts live in infra/.', 'See the deployment guide.',
    '```\nyou must deploy\n```', '<!-- Every feature must be deployed. -->',
  ]) assert.deepEqual(requiresDeploy(rule), [], rule);
});

test('a finding names the line where its sentence starts', () => {
  assert.deepEqual(requiresDeploy('# Rules\n\nKeep it small. Every change\nmust be deployed to dev.\n\n1. Deploy all features to dev.'), [
    { line: 3, text: 'Every change must be deployed to dev.' }, { line: 6, text: 'Deploy all features to dev.' },
  ]);
});

test('doctor warns about contradictory deployment settings without failing', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sf-rules-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  init(root, { name: 'Text Tools' });
  const warnings = () => doctor(root).filter((c) => c.warn);
  assert.deepEqual(warnings(), []);
  const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  writeFileSync(join(root, 'AGENTS.md'), agents + '\nEvery feature must be deployed to dev.\n');
  mkdirSync(join(root, '.factory/roles'), { recursive: true });
  writeFileSync(join(root, '.factory/roles/devops-engineer.md'), 'Always deploy to dev after the reviews.');
  const [warning, ...rest] = warnings();
  assert.equal(rest.length, 0);
  assert.match(warning.detail, /AGENTS\.md:\d+ "Every feature must be deployed to dev\."; \.factory\/roles\/devops-engineer\.md:1 /);
  const { stdout } = spawnSync(process.execPath, [join(import.meta.dirname, '../bin/software-factory.mjs'), 'doctor'], { cwd: root, encoding: 'utf8' });
  assert.match(stdout, /⚠ Project rules ask for deployments/);

  const file = join(root, '.factory/config.json');
  writeFileSync(file, JSON.stringify({
    ...JSON.parse(readFileSync(file, 'utf8')), stages: { threatModel: true, docs: true, deploy: true },
    deployment: { target: 'dev', deploy: 'release deploy dev', teardown: 'release teardown dev' },
  }));
  assert.deepEqual(warnings(), []);
});
