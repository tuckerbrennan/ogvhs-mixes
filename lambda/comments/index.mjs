// mixes.ogvhs.com comments API + social sign-in (Google, Facebook, X, Apple).
// Runs as a Lambda Function URL behind CloudFront at /api/*. No dependencies beyond the Node 22 runtime.
// Config lives in Secrets Manager (SECRET_ID); a provider shows up only once its credentials are filled in.
import crypto from 'node:crypto';
import { DynamoDBClient, QueryCommand, PutItemCommand, DeleteItemCommand, GetItemCommand } from '@aws-sdk/client-dynamodb';
import * as SM from '@aws-sdk/client-secrets-manager';

const SITE = process.env.SITE || 'https://mixes.ogvhs.com';
const TABLE = process.env.TABLE;
const ddb = new DynamoDBClient({});
const sm = new SM.SecretsManagerClient({});
const MAX_LEN = 2000;
const RATE_SECONDS = 15;

let cfg = null, cfgAt = 0;
async function config() {
  if (cfg && Date.now() - cfgAt < 300000) return cfg;
  const r = await sm.send(new SM.GetSecretValueCommand({ SecretId: process.env.SECRET_ID }));
  cfg = JSON.parse(r.SecretString); cfgAt = Date.now();
  return cfg;
}
const ready = (c, p) => {
  const v = c[p] || {};
  if (p === 'apple') return !!(v.clientId && v.teamId && v.keyId && v.privateKey);
  return !!(v.clientId && v.clientSecret);
};
const PROVIDERS = ['google', 'facebook', 'x', 'apple'];

// ---------- helpers ----------
const b64u = (b) => Buffer.from(b).toString('base64url');
const sign = (key, s) => crypto.createHmac('sha256', key).update(s).digest('base64url');
function seal(key, obj) { const p = b64u(JSON.stringify(obj)); return `${p}.${sign(key, p)}`; }
function unseal(key, tok) {
  if (!tok || typeof tok !== 'string') return null;
  const [p, s] = tok.split('.');
  if (!p || !s) return null;
  const want = sign(key, p);
  if (want.length !== s.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(s))) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp && o.exp < Date.now() / 1000 ? null : o; } catch { return null; }
}
function cookies(ev) {
  const out = {};
  const list = ev.cookies || (ev.headers?.cookie ? ev.headers.cookie.split(';') : []);
  for (const c of list) { const i = c.indexOf('='); if (i > 0) out[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); }
  return out;
}
const json = (code, body, extra = {}) => ({ statusCode: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(body), ...extra });
const redirect = (url, cks = []) => ({ statusCode: 302, headers: { location: url, 'cache-control': 'no-store' }, cookies: cks });
const safeReturn = (r) => (typeof r === 'string' && /^\/(?!\/)[^\s\\]*$/.test(r) ? r : '/');
function body(ev) {
  if (!ev.body) return '';
  return ev.isBase64Encoded ? Buffer.from(ev.body, 'base64').toString() : ev.body;
}
async function postForm(url, params, headers = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', ...headers }, body: new URLSearchParams(params) });
  const t = await r.text();
  if (!r.ok) throw new Error(`token ${r.status}: ${t.slice(0, 300)}`);
  return JSON.parse(t);
}
const jwtClaims = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
function appleSecret(a) {
  const now = Math.floor(Date.now() / 1000);
  const h = b64u(JSON.stringify({ alg: 'ES256', kid: a.keyId }));
  const p = b64u(JSON.stringify({ iss: a.teamId, iat: now, exp: now + 3000, aud: 'https://appleid.apple.com', sub: a.clientId }));
  const sig = crypto.sign('sha256', Buffer.from(`${h}.${p}`), { key: a.privateKey, dsaEncoding: 'ieee-p1363' });
  return `${h}.${p}.${b64u(sig)}`;
}
const cb = (p) => `${SITE}/api/auth/${p}/callback`;

// ---------- OAuth ----------
function authorizeUrl(c, p, state, challenge) {
  const v = c[p];
  if (p === 'google') return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: v.clientId, redirect_uri: cb(p), response_type: 'code', scope: 'openid profile', state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' });
  if (p === 'facebook') return 'https://www.facebook.com/v21.0/dialog/oauth?' + new URLSearchParams({ client_id: v.clientId, redirect_uri: cb(p), response_type: 'code', scope: 'public_profile', state });
  if (p === 'x') return 'https://x.com/i/oauth2/authorize?' + new URLSearchParams({ client_id: v.clientId, redirect_uri: cb(p), response_type: 'code', scope: 'users.read tweet.read', state, code_challenge: challenge, code_challenge_method: 'S256' });
  if (p === 'apple') return 'https://appleid.apple.com/auth/authorize?' + new URLSearchParams({ client_id: v.clientId, redirect_uri: cb(p), response_type: 'code', scope: 'name', response_mode: 'form_post', state });
}
async function exchange(c, p, code, verifier, appleUser) {
  const v = c[p];
  if (p === 'google') {
    const t = await postForm('https://oauth2.googleapis.com/token', { code, client_id: v.clientId, client_secret: v.clientSecret, redirect_uri: cb(p), grant_type: 'authorization_code', code_verifier: verifier });
    const cl = jwtClaims(t.id_token); // straight from Google over TLS
    return { id: cl.sub, name: cl.name || cl.given_name || 'Google user', avatar: cl.picture || '' };
  }
  if (p === 'facebook') {
    const t = await (await fetch('https://graph.facebook.com/v21.0/oauth/access_token?' + new URLSearchParams({ client_id: v.clientId, client_secret: v.clientSecret, redirect_uri: cb(p), code }))).json();
    if (!t.access_token) throw new Error('facebook token: ' + JSON.stringify(t).slice(0, 300));
    const me = await (await fetch('https://graph.facebook.com/v21.0/me?' + new URLSearchParams({ fields: 'id,name,picture.type(normal)', access_token: t.access_token }))).json();
    return { id: me.id, name: me.name || 'Facebook user', avatar: me.picture?.data?.url || '' };
  }
  if (p === 'x') {
    const basic = Buffer.from(`${encodeURIComponent(v.clientId)}:${encodeURIComponent(v.clientSecret)}`).toString('base64');
    const t = await postForm('https://api.x.com/2/oauth2/token', { code, grant_type: 'authorization_code', redirect_uri: cb(p), code_verifier: verifier, client_id: v.clientId }, { authorization: `Basic ${basic}` });
    const me = await (await fetch('https://api.x.com/2/users/me?user.fields=profile_image_url', { headers: { authorization: `Bearer ${t.access_token}` } })).json();
    if (!me.data) throw new Error('x me: ' + JSON.stringify(me).slice(0, 300));
    return { id: me.data.id, name: me.data.name ? `${me.data.name} (@${me.data.username})` : `@${me.data.username}`, avatar: me.data.profile_image_url || '' };
  }
  if (p === 'apple') {
    const t = await postForm('https://appleid.apple.com/auth/token', { code, client_id: v.clientId, client_secret: appleSecret(v), redirect_uri: cb(p), grant_type: 'authorization_code' });
    const cl = jwtClaims(t.id_token);
    let name = '';
    try { const u = JSON.parse(appleUser || '{}'); name = [u.name?.firstName, u.name?.lastName].filter(Boolean).join(' '); } catch {}
    return { id: cl.sub, name, avatar: '' };
  }
}

// Apple only sends the name on the first sign-in, so remember names per account.
async function rememberName(uid, name) {
  const k = { slug: { S: `#user#${uid}` }, sk: { S: 'profile' } };
  if (name) { await ddb.send(new PutItemCommand({ TableName: TABLE, Item: { ...k, name: { S: name } } })); return name; }
  const r = await ddb.send(new GetItemCommand({ TableName: TABLE, Key: k }));
  return r.Item?.name?.S || '';
}

// ---------- comments ----------
const isSlug = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,150}$/.test(s);
const toComment = (it) => ({ id: it.sk.S, user: it.uid.S, name: it.name.S, avatar: it.avatar?.S || '', provider: it.provider.S, text: it.text.S, at: it.at.S });

export async function handler(ev) {
  const c = await config();
  const method = ev.requestContext?.http?.method || 'GET';
  const path = ev.rawPath || '/';
  // Only accept requests that came through CloudFront.
  if (c.originToken && ev.headers?.['x-origin-token'] !== c.originToken) return json(403, { error: 'forbidden' });
  const ck = cookies(ev);
  const me = unseal(c.sessionKey, ck.mc_session);
  const q = ev.queryStringParameters || {};
  const secure = 'Path=/api; HttpOnly; Secure';

  try {
    if (path === '/api/me') {
      return json(200, { user: me ? { id: me.uid, name: me.name, avatar: me.avatar, provider: me.p, admin: (c.admins || []).includes(me.uid) } : null, providers: PROVIDERS.filter((p) => ready(c, p)) });
    }
    if (path === '/api/logout' && method === 'POST') {
      return json(200, { ok: true }, { cookies: [`mc_session=; ${secure}; SameSite=Lax; Max-Age=0`] });
    }
    const m = path.match(/^\/api\/auth\/(google|facebook|x|apple)\/(start|callback)$/);
    if (m) {
      const [, p, step] = m;
      if (!ready(c, p)) return json(404, { error: `${p} sign-in is not set up yet` });
      if (step === 'start') {
        const verifier = b64u(crypto.randomBytes(32));
        const challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
        const nonce = b64u(crypto.randomBytes(16));
        const st = seal(c.sessionKey, { n: nonce, p, r: safeReturn(q.return), exp: Math.floor(Date.now() / 1000) + 600 });
        // SameSite=None so Apple's cross-site form POST still carries it.
        return redirect(authorizeUrl(c, p, st, challenge), [`mc_oauth=${nonce}.${verifier}; ${secure}; SameSite=None; Max-Age=600`]);
      }
      const params = method === 'POST' ? Object.fromEntries(new URLSearchParams(body(ev))) : q;
      const st = unseal(c.sessionKey, params.state);
      const [nonce, verifier] = (ck.mc_oauth || '').split('.');
      const back = st?.r || '/';
      const clear = `mc_oauth=; ${secure}; SameSite=None; Max-Age=0`;
      if (params.error || !params.code) return redirect(`${SITE}${back}#comments`, [clear]);
      if (!st || st.p !== p || !nonce || st.n !== nonce) return redirect(`${SITE}${back}#signin-failed`, [clear]);
      const u = await exchange(c, p, params.code, verifier, params.user);
      const uid = `${p}:${u.id}`;
      const name = (await rememberName(uid, u.name)) || (p === 'apple' ? 'Apple user' : 'Listener');
      const sess = seal(c.sessionKey, { uid, p, name: name.slice(0, 80), avatar: u.avatar.slice(0, 500), exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 60 });
      return redirect(`${SITE}${back}#comments`, [clear, `mc_session=${sess}; ${secure}; SameSite=Lax; Max-Age=${60 * 60 * 24 * 60}`]);
    }
    if (path === '/api/comments' && method === 'GET') {
      if (!isSlug(q.slug)) return json(400, { error: 'bad slug' });
      const r = await ddb.send(new QueryCommand({ TableName: TABLE, KeyConditionExpression: 'slug = :s', ExpressionAttributeValues: { ':s': { S: q.slug } }, ScanIndexForward: true, Limit: 500 }));
      return json(200, { comments: (r.Items || []).map(toComment) });
    }
    if (path === '/api/comments' && method === 'POST') {
      if (!me) return json(401, { error: 'sign in first' });
      if (!(ev.headers?.['content-type'] || '').startsWith('application/json')) return json(415, { error: 'json only' });
      const b = JSON.parse(body(ev) || '{}');
      const text = String(b.text || '').replace(/\r/g, '').trim();
      if (!isSlug(b.slug)) return json(400, { error: 'bad slug' });
      if (!text) return json(400, { error: 'empty comment' });
      if (text.length > MAX_LEN) return json(400, { error: `keep it under ${MAX_LEN} characters` });
      // simple per-user rate limit
      const rk = { slug: { S: `#user#${me.uid}` }, sk: { S: 'last' } };
      const last = await ddb.send(new GetItemCommand({ TableName: TABLE, Key: rk }));
      if (last.Item && Date.now() - Number(last.Item.t.N) < RATE_SECONDS * 1000) return json(429, { error: 'slow down a little' });
      await ddb.send(new PutItemCommand({ TableName: TABLE, Item: { ...rk, t: { N: String(Date.now()) } } }));
      const at = new Date().toISOString();
      const item = { slug: { S: b.slug }, sk: { S: `${at}#${b64u(crypto.randomBytes(6))}` }, uid: { S: me.uid }, provider: { S: me.p }, name: { S: me.name }, avatar: { S: me.avatar || '' }, text: { S: text }, at: { S: at } };
      await ddb.send(new PutItemCommand({ TableName: TABLE, Item: item }));
      return json(201, { comment: toComment(item) });
    }
    if (path === '/api/comments' && method === 'DELETE') {
      if (!me) return json(401, { error: 'sign in first' });
      if (!isSlug(q.slug) || !q.id) return json(400, { error: 'bad request' });
      const key = { slug: { S: q.slug }, sk: { S: q.id } };
      const cur = await ddb.send(new GetItemCommand({ TableName: TABLE, Key: key }));
      if (!cur.Item) return json(404, { error: 'not found' });
      if (cur.Item.uid.S !== me.uid && !(c.admins || []).includes(me.uid)) return json(403, { error: 'not yours' });
      await ddb.send(new DeleteItemCommand({ TableName: TABLE, Key: key }));
      return json(200, { ok: true });
    }
    return json(404, { error: 'not found' });
  } catch (err) {
    console.error(err);
    if (path.startsWith('/api/auth/')) return redirect(`${SITE}/#signin-failed`);
    return json(500, { error: 'something went wrong' });
  }
}
