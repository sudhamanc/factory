import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCredentials, validate } from '../src/telemetry/credentials.mjs';

const VALID = {
  publicKey: 'pk-lf-abc12345def678',
  secretKey: 'sk-lf-xyz98765uvw432',
  baseUrl: 'https://us.cloud.langfuse.com',
};
const ENV = { baseUrl: 'https://us.cloud.langfuse.com', credentials: { source: 'env' } };
const AWS = {
  baseUrl: 'https://us.cloud.langfuse.com',
  credentials: { source: 'aws-secrets-manager', secretId: 'acme/langfuse' },
};
const client = (secret, error) => ({
  async send(input) {
    assert.equal(input.SecretId, 'acme/langfuse');
    if (error) throw error;
    return { SecretString: secret };
  },
});
function capture() {
  const lines = [];
  return { lines, warn: (m) => lines.push(m) };
}

test('environment credentials resolve with the configured host', async () => {
  const env = { LANGFUSE_PUBLIC_KEY: VALID.publicKey, LANGFUSE_SECRET_KEY: VALID.secretKey };
  assert.deepEqual(await resolveCredentials(ENV, { env }), VALID);
});

test('missing environment keys disable tracing without throwing', async () => {
  const { lines, warn } = capture();
  assert.equal(await resolveCredentials(ENV, { env: {}, warn }), null);
  assert.match(lines[0], /LANGFUSE_PUBLIC_KEY/);
});

test('a base URL on another host is rejected (host pin)', async () => {
  const env = {
    LANGFUSE_PUBLIC_KEY: VALID.publicKey,
    LANGFUSE_SECRET_KEY: VALID.secretKey,
    LANGFUSE_BASE_URL: 'https://evil.example',
  };
  const { lines, warn } = capture();
  assert.equal(await resolveCredentials(ENV, { env, warn }), null);
  assert.match(lines[0], /host/);
});

test('AWS Secrets Manager source parses the secret JSON', async () => {
  assert.deepEqual(await resolveCredentials(AWS, { client: client(JSON.stringify(VALID)) }), VALID);
});

test('AWS failures never leak values and never throw', async () => {
  const secret = JSON.stringify({ ...VALID, secretKey: 'sk-lf-SENTINEL-VALUE' });
  for (const c of [
    client(undefined),
    client('{not json'),
    client(secret.replace('pk-lf-', 'pk-xx-')),
    client(null, Object.assign(Error('sk-lf-SENTINEL-VALUE in message'), { name: 'ExpiredTokenException' })),
  ]) {
    const { lines, warn } = capture();
    assert.equal(await resolveCredentials(AWS, { client: c, warn }), null);
    assert.equal(lines.length, 1);
    assert.doesNotMatch(lines.join(''), /SENTINEL/);
  }
});

test('configuration errors disable tracing', async () => {
  assert.equal(await resolveCredentials({ ...AWS, credentials: { source: 'aws-secrets-manager' } }), null);
  assert.equal(await resolveCredentials({ ...ENV, credentials: { source: 'vault' } }), null);
  assert.equal(await resolveCredentials({ ...ENV, baseUrl: 'not a url' }), null);
});

test('validation rules', () => {
  const host = 'us.cloud.langfuse.com';
  assert.ok(validate(VALID, host).credentials);
  assert.match(validate([], host).failure, /object/);
  assert.match(validate({ ...VALID, secretKey: 'x' }, host).failure, /sk-lf-/);
  assert.match(validate({ ...VALID, baseUrl: 'http://us.cloud.langfuse.com' }, host).failure, /https/);
  assert.match(validate({ ...VALID, baseUrl: '::' }, host).failure, /valid URL/);
  assert.equal(validate({ ...VALID, baseUrl: VALID.baseUrl + '/path' }, host).credentials.baseUrl, VALID.baseUrl);
});
