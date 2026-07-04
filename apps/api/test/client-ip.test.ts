import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CLIENT_IP_HEADER, createAuth } from '../src/auth';
import { session as sessionTable } from '../src/db/schema';
import { setupTestApp, type TestHarness, TURNSTILE_VALID_TOKEN } from './harness';

const PASSWORD = 'correct-horse-battery';

let h: TestHarness;

beforeAll(async () => {
  h = await setupTestApp();
});

afterAll(async () => {
  await h.teardown();
});

/** Join + admit a member so a sign-in can mint a session. */
async function admitMember(username: string): Promise<void> {
  const res = await h.request('/api/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD, turnstileToken: TURNSTILE_VALID_TOKEN }),
  });
  expect(res.status).toBe(201);
  await h.admitByUsername(username);
}

function signIn(username: string, headers: Record<string, string> = {}): Promise<Response> {
  return h.request('/api/auth/sign-in/username', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ username, password: PASSWORD }),
  });
}

/**
 * The ipAddress Better Auth recorded on the member's (single) session. Session
 * rows and rate-limit buckets resolve the IP through the same getIp(headers,
 * options) call, so the stored value is a faithful probe of the bucket key.
 */
async function sessionIp(username: string): Promise<string | null> {
  const userId = await h.userIdByUsername(username);
  const rows = await h.db.select().from(sessionTable).where(eq(sessionTable.userId, userId));
  expect(rows).toHaveLength(1);
  return rows[0]!.ipAddress;
}

describe('client IP resolution for Better Auth (rate-limit buckets, session records)', () => {
  it('resolves the client from the leftmost x-forwarded-for hop (Railway-shaped proxying)', async () => {
    await admitMember('xffamy');

    // Railway delivers "client, <railway hop>" — multi-hop, which Better Auth
    // alone refuses to trust (it would fall back to one shared bucket).
    const res = await signIn('xffamy', { 'x-forwarded-for': '203.0.113.7, 100.64.0.9' });
    expect(res.status).toBe(200);

    await expect(sessionIp('xffamy')).resolves.toBe('203.0.113.7');
  });

  it('ignores an inbound copy of the client-ip header — a caller cannot pick their bucket', async () => {
    await admitMember('spoofsam');

    const res = await signIn('spoofsam', {
      [CLIENT_IP_HEADER]: '9.9.9.9',
      'x-forwarded-for': '203.0.113.7, 100.64.0.9',
    });
    expect(res.status).toBe(200);

    await expect(sessionIp('spoofsam')).resolves.toBe('203.0.113.7');
  });

  it('falls back to localhost when no proxy header is present (local dev/test)', async () => {
    await admitMember('localliz');

    const res = await signIn('localliz');
    expect(res.status).toBe(200);

    await expect(sessionIp('localliz')).resolves.toBe('127.0.0.1');
  });
});

describe('createAuth advanced config', () => {
  it('keeps cross-subdomain cookies alongside the ip header config', () => {
    const auth = createAuth({
      db: h.db,
      secret: 'test-secret-not-for-production',
      baseURL: 'http://localhost:3000',
      trustedOrigins: [],
      cookieDomain: 'codeclub.wales',
    });

    expect(auth.options.advanced?.ipAddress?.ipAddressHeaders).toEqual([CLIENT_IP_HEADER]);
    expect(auth.options.advanced?.crossSubDomainCookies).toEqual({
      enabled: true,
      domain: 'codeclub.wales',
    });
  });
});
