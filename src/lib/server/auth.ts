import { createHash, randomBytes } from 'node:crypto';
import * as oidc from 'openid-client';
import type { Cookies } from '@sveltejs/kit';
import { config } from './config';
import { requestLanguage } from '$lib/names';
import { db, withTransaction } from './db';
import { now } from './clock';
import { INVITE_COOKIE, inviteHash, releaseEmptyHousehold } from './household';
import { appLoginParameters, appRedirect, AppLoginFailure, bearerIdentity, issueAppCode } from './app-auth';

export const SESSION_COOKIE = 'fytorium_session';
const LOGIN_COOKIE = 'fytorium_login';
// Idle time, as for app devices. Use extends it at most once a day.
const SESSION_SECONDS = 90 * 24 * 60 * 60;
const SESSION_RENEW_MS = 24 * 60 * 60 * 1000;

export type Identity = {
  language: 'en' | 'nb' | 'el';
  member: { id: string; role: 'owner' | 'family' | 'sitter' };
  household: { id: string; name: string; timezone: string; isServer: boolean };
};
export type HouseholdZone = Pick<Identity['household'], 'id' | 'timezone'>;

let oidcConfig: Promise<oidc.Configuration> | undefined;
function provider() {
  const settings = config();
  oidcConfig ??= oidc.discovery(settings.oidcIssuer, settings.oidcClientId, settings.oidcClientSecret,
    oidc.ClientSecretBasic(settings.oidcClientSecret), {
      execute: [oidc.enableNonRepudiationChecks, ...(settings.allowInsecureOidc ? [oidc.allowInsecureRequests] : [])],
    }).catch(error => { oidcConfig = undefined; throw error; });
  return oidcConfig;
}

function randomToken() {
  return randomBytes(32).toString('base64url');
}

function hash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function cookieOptions(maxAge: number) {
  return { path: '/', httpOnly: true, sameSite: 'lax' as const, secure: config().oidcRedirectUrl.protocol === 'https:', maxAge };
}

export async function startLogin(cookies: Cookies, url: URL): Promise<URL> {
  const app = appLoginParameters(url);
  const client = await provider();
  const token = randomToken();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const verifier = oidc.randomPKCECodeVerifier();
  const challenge = await oidc.calculatePKCECodeChallenge(verifier);
  const time = now();
  await db().query('DELETE FROM login_transactions WHERE expires_at <= $1', [time]);
  await db().query('DELETE FROM sessions WHERE expires_at <= $1', [time]);
  await db().query(
    "INSERT INTO login_transactions (token_hash, state, nonce, verifier, expires_at, app_challenge, app_state) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [hash(token), state, nonce, verifier, new Date(time.getTime() + 600_000), app?.challenge ?? null, app?.state ?? null],
  );
  cookies.set(LOGIN_COOKIE, token, cookieOptions(600));
  return oidc.buildAuthorizationUrl(client, {
    redirect_uri: config().oidcRedirectUrl.href, scope: 'openid profile email', response_type: 'code', state, nonce,
    code_challenge: challenge, code_challenge_method: 'S256',
  });
}

export async function finishLogin(url: URL, cookies: Cookies): Promise<string> {
  const token = cookies.get(LOGIN_COOKIE);
  const pendingInvite = cookies.get(INVITE_COOKIE);
  // SvelteKit defaults deletion to Secure, which HTTP browsers refuse even for an HTTP cookie.
  cookies.delete(INVITE_COOKIE, cookieOptions(0));
  cookies.delete(LOGIN_COOKIE, cookieOptions(0));
  if (!token) throw new Error('Missing login transaction');
  const result = await db().query<{ state: string; nonce: string; verifier: string; expires_at: Date; app_challenge: string | null; app_state: string | null }>(
    'DELETE FROM login_transactions WHERE token_hash = $1 RETURNING state, nonce, verifier, expires_at, app_challenge, app_state', [hash(token)],
  );
  const transaction = result.rows[0];
  if (!transaction) throw new Error('Expired or already used login transaction');
  const app = transaction.app_challenge && transaction.app_state ? { challenge: transaction.app_challenge, state: transaction.app_state } : undefined;
  try {
    if (transaction.expires_at <= now()) throw new Error('Expired or already used login transaction');
    // Use the configured redirect origin, not a forwarded Host header.
    const callback = new URL(config().oidcRedirectUrl);
    callback.search = url.search;
    const tokens = await oidc.authorizationCodeGrant(await provider(), callback, {
      pkceCodeVerifier: transaction.verifier, expectedState: transaction.state, expectedNonce: transaction.nonce, idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims?.sub) throw new Error('Missing OIDC subject');
    const session = randomToken();
    const accepted = await withTransaction(async (client) => {
      // Serialize first login across app replicas so only one subject becomes owner.
      await client.query('SELECT pg_advisory_xact_lock(20261011)');
      // Care writes lock the household before the member. Use the same order, so an invite cannot deadlock with one.
      if (pendingInvite) await client.query('SELECT h.id FROM households h JOIN members m ON m.household_id = h.id WHERE m.issuer = $1 AND m.subject = $2 FOR UPDATE OF h', [claims.iss, claims.sub]);
      const existing = await client.query<{ id: string; household_id: string; removed_at: Date | null }>('SELECT id, household_id, removed_at FROM members WHERE issuer = $1 AND subject = $2 FOR UPDATE', [claims.iss, claims.sub]);
      const previousMember = existing.rows[0];
      let memberId = previousMember?.id;
      if (pendingInvite) {
        const invite = (await client.query(`SELECT * FROM household_invites WHERE token_hash = $1
          AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > $2 FOR UPDATE`, [inviteHash(pendingInvite), now()])).rows[0];
        if (!invite) return false;
        const sameHousehold = previousMember?.household_id === invite.household_id;
        // Someone who logged in before opening their invite may leave the empty household that login created.
        const moves = previousMember && !previousMember.removed_at && !sameHousehold
          && await releaseEmptyHousehold(client, previousMember.id, previousMember.household_id);
        // A repeat holiday can restore a removed member, but cannot move them to another household.
        if (previousMember && !moves && (!previousMember.removed_at || !sameHousehold)) return false;
        if (previousMember) {
          await client.query('UPDATE members SET removed_at = NULL, role = $2, household_id = $3, completion_notices_enabled = false WHERE id = $1', [memberId, invite.role, invite.household_id]);
          await client.query('DELETE FROM plant_shares WHERE member_id = $1', [memberId]);
          if (moves) {
            await client.query('DELETE FROM household_invites WHERE household_id = $1', [previousMember.household_id]);
            await client.query('DELETE FROM households WHERE id = $1', [previousMember.household_id]);
          }
        } else {
          const member = await client.query<{ id: string }>('INSERT INTO members (issuer, subject, role, household_id) VALUES ($1,$2,$3,$4) RETURNING id', [claims.iss, claims.sub, invite.role, invite.household_id]);
          memberId = member.rows[0].id;
        }
        if (invite.role === 'sitter') await client.query(`INSERT INTO plant_shares (member_id, household_id, plant_id)
          SELECT $1, ip.household_id, ip.plant_id FROM invite_plants ip JOIN plants p ON p.id = ip.plant_id AND p.household_id = ip.household_id
          WHERE ip.invite_id = $2 AND p.status = 'active'`, [memberId, invite.id]);
        await client.query('UPDATE household_invites SET consumed_at = $2 WHERE id = $1', [invite.id, now()]);
      } else if (previousMember?.removed_at) {
        return false;
      } else if (!memberId) {
        const server = await client.query('SELECT id FROM households WHERE is_server');
        if (server.rowCount && !config().newHouseholds) return false;
        const household = await client.query<{ id: string }>('INSERT INTO households (is_server) VALUES ($1) RETURNING id', [!server.rowCount]);
        const member = await client.query<{ id: string }>("INSERT INTO members (issuer, subject, role, household_id) VALUES ($1, $2, 'owner', $3) RETURNING id", [claims.iss, claims.sub, household.rows[0].id]);
        memberId = member.rows[0].id;
      }
      if (!memberId) throw new Error('Missing member');
      const displayName = [claims.name, claims.email].find(value => typeof value === 'string' && value.trim());
      if (displayName) await client.query('UPDATE members SET display_name = $1 WHERE id = $2', [displayName, memberId]);
      if (app) return issueAppCode(client, memberId, app);
      const previous = cookies.get(SESSION_COOKIE);
      if (previous) await client.query('DELETE FROM sessions WHERE token_hash = $1', [hash(previous)]);
      await client.query('INSERT INTO sessions (token_hash, member_id, expires_at) VALUES ($1, $2, $3)', [hash(session), memberId, new Date(now().getTime() + SESSION_SECONDS * 1000)]);
      return '/';
    });
    if (!accepted) return app ? appRedirect(app.state, { error: 'not_member' }) : '/auth/not-member';
    if (!app) cookies.set(SESSION_COOKIE, session, cookieOptions(SESSION_SECONDS));
    return accepted;
  } catch (cause) {
    if (app) {
      const failure = url.searchParams.get('error') === 'access_denied' ? 'access_denied' : 'server_error';
      throw new AppLoginFailure(appRedirect(app.state, { error: failure }), failure, cause);
    }
    throw cause;
  }
}

export async function identity(cookies: Cookies, request?: Request): Promise<Identity | null> {
  if (request?.headers.has('authorization')) return bearerIdentity(request);
  const token = cookies.get(SESSION_COOKIE);
  if (!token) return null;
  const time = now();
  const result = await db().query<{ member_id: string; role: Identity['member']['role']; household_id: string; name: string; timezone: string; is_server: boolean; expires_at: Date }>(
    `SELECT m.id AS member_id, m.role, h.id AS household_id, h.name, COALESCE(h.timezone, $3) AS timezone, h.is_server, s.expires_at
     FROM sessions s JOIN members m ON m.id = s.member_id JOIN households h ON h.id = m.household_id
     WHERE s.token_hash = $1 AND s.expires_at > $2 AND m.removed_at IS NULL`, [hash(token), time, config().householdTimezone],
  );
  const row = result.rows[0];
  if (!row) { cookies.delete(SESSION_COOKIE, cookieOptions(0)); return null; }
  const expires = new Date(time.getTime() + SESSION_SECONDS * 1000);
  if (expires.getTime() - row.expires_at.getTime() >= SESSION_RENEW_MS) {
    const renewed = await db().query('UPDATE sessions SET expires_at = $2 WHERE token_hash = $1 AND expires_at = $3', [hash(token), expires, row.expires_at]);
    if (renewed.rowCount) cookies.set(SESSION_COOKIE, token, cookieOptions(SESSION_SECONDS));
  }
  return { language: requestLanguage(request?.headers.get('accept-language') ?? null), member: { id: row.member_id, role: row.role }, household: { id: row.household_id, name: row.name, timezone: row.timezone, isServer: row.is_server } };
}

export async function logout(cookies: Cookies) {
  const token = cookies.get(SESSION_COOKIE);
  if (token) await db().query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
  cookies.delete(SESSION_COOKIE, cookieOptions(0));
}
