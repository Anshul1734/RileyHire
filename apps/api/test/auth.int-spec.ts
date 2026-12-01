import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerUser, startApp, type TestApp } from './helpers.js';

let t: TestApp;

beforeAll(async () => {
  t = await startApp();
});
afterAll(async () => {
  await t.close();
});

const refreshCookie = (res: { headers: Record<string, unknown> }) =>
  ((res.headers['set-cookie'] as string[] | undefined) ?? []).find((c) => c.startsWith('vic_refresh='))?.split(';')[0];

describe('auth', () => {
  it('registers, logs in and returns the profile', async () => {
    const u = await registerUser(t, 'auth');
    expect(u.cookie).toMatch(/^vic_refresh=/);
    const login = await t.http.post('/auth/login').send({ email: u.email.toUpperCase(), password: 'correct horse battery' }).expect(200);
    expect(login.body.user.email).toBe(u.email);
    const me = await t.http.get('/users/me').set('Authorization', `Bearer ${login.body.accessToken}`).expect(200);
    expect(me.body).toMatchObject({ email: u.email, retainAudio: false });
  });

  it('rejects duplicate emails, bad passwords and invalid bodies', async () => {
    const u = await registerUser(t, 'dup');
    await t.http.post('/auth/register').send({ email: u.email, password: 'another password' }).expect(409);
    await t.http.post('/auth/login').send({ email: u.email, password: 'wrong password!' }).expect(401);
    const invalid = await t.http.post('/auth/register').send({ email: 'not-an-email', password: 'x' }).expect(400);
    expect(JSON.stringify(invalid.body.message)).toMatch(/email|8 characters/);
  });

  it('requires a valid access token on protected routes', async () => {
    await t.http.get('/users/me').expect(401);
    await t.http.get('/users/me').set('Authorization', 'Bearer not-a-jwt').expect(401);
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const u = await registerUser(t, 'rotate');
    const first = await t.http.post('/auth/refresh').set('Cookie', u.cookie).expect(200);
    const rotated = refreshCookie(first);
    expect(rotated).toBeDefined();
    expect(rotated).not.toBe(u.cookie);

    // Presenting the already-rotated token again looks like theft: the family is revoked.
    await t.http.post('/auth/refresh').set('Cookie', u.cookie).expect(401);
    await t.http.post('/auth/refresh').set('Cookie', rotated!).expect(401);
  });

  it('accepts a refresh token in the body for non-browser clients', async () => {
    const u = await registerUser(t, 'body');
    const token = decodeURIComponent(u.cookie.split('=')[1]);
    const res = await t.http.post('/auth/refresh').send({ refreshToken: token }).expect(200);
    expect(res.body.refreshToken).toBeTypeOf('string');
  });

  it('rate limits auth routes', async () => {
    process.env.AUTH_RATE_LIMIT = '3';
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 6; i++) {
        statuses.push((await t.http.post('/auth/login').send({ email: 'nobody@example.com', password: 'whatever123' })).status);
      }
      expect(statuses).toContain(429);
    } finally {
      process.env.AUTH_RATE_LIMIT = '1000';
    }
  });

  it('updates settings', async () => {
    const u = await registerUser(t, 'settings');
    const res = await t.http.patch('/users/me').set(u.auth).send({ retainAudio: true }).expect(200);
    expect(res.body.retainAudio).toBe(true);
  });
});
