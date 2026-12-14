/**
 * Langfuse credential resolution for the tracing plugin and the dashboard.
 *
 * Sources (`.factory/config.json` → telemetry.langfuse.credentials):
 *   { "source": "env" }   LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY (+ optional LANGFUSE_BASE_URL)
 *   { "source": "aws-secrets-manager", "secretId": "...", "region": "...", "profile": "..." }
 *       SecretString JSON {publicKey, secretKey, baseUrl}
 *
 * Never throws and never logs values. The base URL host is pinned to the
 * configured `telemetry.langfuse.baseUrl` host so a tampered secret or
 * environment cannot redirect traces elsewhere.
 */

const TIMEOUT_MS = 5000;

export function validate(record, allowedHost) {
  if (!record || typeof record !== 'object' || Array.isArray(record))
    return { failure: 'credentials are not an object' };
  const { publicKey, secretKey, baseUrl } = record;
  if (typeof publicKey !== 'string' || typeof secretKey !== 'string' || typeof baseUrl !== 'string')
    return { failure: 'missing or non-string publicKey/secretKey/baseUrl' };
  if (!publicKey.startsWith('pk-lf-')) return { failure: 'publicKey does not carry the pk-lf- prefix' };
  if (!secretKey.startsWith('sk-lf-')) return { failure: 'secretKey does not carry the sk-lf- prefix' };
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return { failure: 'baseUrl is not a valid URL' };
  }
  if (url.protocol !== 'https:') return { failure: 'baseUrl is not https' };
  if (url.hostname.toLowerCase() !== allowedHost)
    return { failure: 'baseUrl host does not match telemetry.langfuse.baseUrl' };
  return { credentials: { publicKey, secretKey, baseUrl: url.origin } };
}

async function awsSecret(spec, client) {
  if (!client) {
    const { SecretsManagerClient, GetSecretValueCommand } = await import('@aws-sdk/client-secrets-manager');
    const sm = new SecretsManagerClient({
      ...(spec.profile ? { profile: spec.profile } : {}),
      ...(spec.region ? { region: spec.region } : {}),
      requestHandler: { requestTimeout: TIMEOUT_MS },
      maxAttempts: 1,
    });
    client = { send: (input) => sm.send(new GetSecretValueCommand(input)) };
  }
  const response = await client.send({ SecretId: spec.secretId });
  if (response.SecretString === undefined) throw Object.assign(Error('secret has no SecretString'), { safe: true });
  try {
    return JSON.parse(response.SecretString);
  } catch {
    throw Object.assign(Error('secret is not JSON'), { safe: true });
  }
}

/**
 * @param {{ baseUrl: string, credentials: { source: string, secretId?: string, region?: string, profile?: string } }} langfuse
 * @param {{ env?: Record<string, string|undefined>, client?: { send(i: { SecretId: string }): Promise<{ SecretString?: string }> }, warn?: (m: string) => void }} [options]
 * @returns {Promise<{ publicKey: string, secretKey: string, baseUrl: string } | null>}
 */
export async function resolveCredentials(langfuse, options = {}) {
  const { env = process.env, client, warn = () => {} } = options;
  let host;
  try {
    host = new URL(langfuse.baseUrl).hostname.toLowerCase();
  } catch {
    warn('telemetry.langfuse.baseUrl is not a valid URL; tracing disabled');
    return null;
  }
  const spec = langfuse.credentials || { source: 'env' };
  try {
    let record;
    if (spec.source === 'env') {
      record = {
        publicKey: env.LANGFUSE_PUBLIC_KEY,
        secretKey: env.LANGFUSE_SECRET_KEY,
        baseUrl: env.LANGFUSE_BASE_URL || env.LANGFUSE_HOST || langfuse.baseUrl,
      };
      if (!record.publicKey || !record.secretKey) {
        warn('LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY are not set; tracing disabled');
        return null;
      }
    } else if (spec.source === 'aws-secrets-manager') {
      if (typeof spec.secretId !== 'string' || !spec.secretId) {
        warn('credentials.secretId is required for aws-secrets-manager; tracing disabled');
        return null;
      }
      record = await awsSecret(spec, client);
    } else {
      warn(`unknown credentials source ${JSON.stringify(spec.source)}; tracing disabled`);
      return null;
    }
    const result = validate(record, host);
    if (result.failure) {
      warn(`invalid Langfuse credentials: ${result.failure}; tracing disabled`);
      return null;
    }
    return result.credentials ?? null;
  } catch (error) {
    const reason = error?.safe ? error.message : error?.name || 'Error';
    warn(`credential resolution failed: ${reason}; tracing disabled`);
    return null;
  }
}
