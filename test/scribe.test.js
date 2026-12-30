import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import scribe from "../api/scribe.js";
import { seal, SESSION, unseal } from "../scribe/auth.js";
import { SCOPES } from "../scribe/google.js";

const O = "https://www.example.test";
const OK = { GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "cs", SCRIBE_EMAIL: "Owner@example.com", SCRIBE_SECRET: "x".repeat(40), SCRIBE_ORIGIN: O };
const go = (path = "", { cookie, origin, method = "GET" } = {}) => {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (origin) headers.origin = origin;
  return scribe.fetch(new Request(`${O}/api/scribe${path}`, { method, headers }));
};
const session = (o = {}, s = 60, secret = OK.SCRIBE_SECRET, use = "session") =>
  `${SESSION}=${seal(secret, use, { email: "owner@example.com", refresh: "r-secret", ...o }, s)}`;
test.beforeEach(() => Object.assign(process.env, OK));

// Répond à la place de Google et de Gmail, et note les appels.
async function withGmail({ token = [200, { access_token: "a-secret" }], gmail = [200, {}] }, run) {
  const real = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET" });
    const [status, body] = String(url).includes("/token") ? token : gmail;
    return Response.json(body, { status });
  };
  try { return { res: await run(), calls }; } finally { globalThis.fetch = real; }
}

// Joue une connexion complète avec un faux Google.
async function login(claims = {}, { state, dropCookie, noCode, tokenStatus = 200, token = {} } = {}) {
  const start = await go("?route=login");
  const to = new URL(start.headers.get("location"));
  const flow = start.headers.get("set-cookie").split(";")[0];
  let sent;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    sent = init.body;
    const id = { iss: "https://accounts.google.com", aud: "cid", exp: Date.now() / 1000 + 60, nonce: to.searchParams.get("nonce"), email: "owner@example.com", email_verified: true, ...claims };
    return Response.json({ id_token: `h.${Buffer.from(JSON.stringify(id)).toString("base64url")}.s`, refresh_token: "r-secret", scope: ["openid", ...SCOPES].join(" "), ...token }, { status: tokenStatus });
  };
  try {
    const res = await go(`?route=callback${noCode ? "&error=access_denied" : "&code=abc"}&state=${state ?? to.searchParams.get("state")}`, { cookie: dropCookie ? undefined : flow });
    return { res, to, sent, start };
  } finally {
    globalThis.fetch = real;
  }
}

test("le bon compte entre et sa session ouvre la page", async () => {
  const { res, to, sent, start } = await login();
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/scribe");
  assert.equal(to.searchParams.get("redirect_uri"), `${O}/scribe/callback`);
  assert.deepEqual(to.searchParams.get("scope").split(" "), ["openid", "email", ...SCOPES]);
  assert.equal(to.searchParams.get("access_type"), "offline");
  assert.doesNotMatch(Buffer.from(res.headers.getSetCookie()[0].split(/[=;]/)[1], "base64url").toString("latin1"), /r-secret|owner/);
  assert.ok(sent.get("code_verifier"));
  const [s] = res.headers.getSetCookie();
  for (const f of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) {
    assert.match(s, new RegExp(f));
    assert.match(start.headers.get("set-cookie"), new RegExp(f));
  }
  const { res: home } = await withGmail({}, () => go("", { cookie: s.split(";")[0] }));
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Gmail est connecté/);
});

for (const [name, claims, opts] of [
  ["autre compte", { email: "other@example.com" }],
  ["adresse absente", { email: undefined }],
  ["adresse non vérifiée", { email_verified: false }],
  ["autre application", { aud: "zzz" }],
  ["autre émetteur", { iss: "https://evil.test" }],
  ["jeton expiré", { exp: 1 }],
  ["mauvais nonce", { nonce: "n" }],
  ["mauvais state", {}, { state: "faux" }],
  ["cookie de départ absent", {}, { dropCookie: true }],
  ["refus de Google", {}, { tokenStatus: 400 }],
  ["accord annulé", {}, { noCode: true }],
  ["case Gmail non cochée", {}, { token: { scope: `openid ${SCOPES[0]}` } }],
  ["pas d'accès durable", {}, { token: { refresh_token: undefined } }],
]) test(`refusé : ${name}`, async () => {
  const { res } = await login(claims, opts);
  assert.equal(res.status, 403);
  assert.ok(!res.headers.getSetCookie().some((c) => c.startsWith(`${SESSION}=`)));
});

for (const [name, cookie] of [
  ["aucun cookie", undefined],
  ["cookie inventé", `${SESSION}=abc.def`],
  ["cookie vide", `${SESSION}=`],
  ["session sans accès Gmail", session({ refresh: undefined })],
  ["session expirée", session({}, -1)],
  ["autre secret", session({}, 60, "y".repeat(40))],
  ["autre adresse", session({ email: "other@example.com" })],
  ["jeton de connexion réutilisé en session", session({}, 60, OK.SCRIBE_SECRET, "flow")],
  ["contenu modifié", (() => { const b = Buffer.from(session().split("=")[1], "base64url"); b[40] ^= 1; return `${SESSION}=${b.toString("base64url")}`; })()],
]) test(`fermé : ${name}`, async () => {
  for (const p of ["", "?route=logout", "?route=nimporte"]) {
    const res = await go(p, { cookie });
    assert.equal(res.status, 401);
    assert.doesNotMatch(await res.text(), /Gmail/);
  }
});

test("fermé tant que la configuration est incomplète", async () => {
  for (const k of Object.keys(OK)) {
    delete process.env[k];
    assert.equal((await go("", { cookie: session() })).status, 503, k);
    process.env[k] = OK[k];
  }
  process.env.SCRIBE_SECRET = "court";
  assert.equal((await go()).status, 503);
});

test("déconnexion : seulement depuis le site", async () => {
  const cookie = session();
  assert.equal((await go("?route=logout", { method: "POST", cookie })).status, 403);
  assert.equal((await go("?route=logout", { method: "POST", cookie, origin: "https://evil.test" })).status, 403);
  const res = await go("?route=logout", { method: "POST", cookie, origin: O });
  assert.equal(res.status, 303);
  assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
});

test("jamais en cache ni intégrable ailleurs", async () => {
  for (const p of ["", "?route=login"]) {
    const h = (await go(p)).headers;
    assert.match(h.get("cache-control"), /no-store/);
    assert.match(h.get("content-security-policy"), /frame-ancestors 'none'/);
  }
});

test("aucune adresse mail dans le code publié", () => {
  for (const f of ["api/scribe.js", "scribe/auth.js", "scribe/google.js", "scribe/pages.js", "vercel.json"])
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), /[\w.]+@[\w-]+\.\w/);
});

for (const [name, answers, expected] of [
  ["accès retiré", { token: [400, { error: "invalid_grant" }] }, /a expiré/],
  ["API non activée", { gmail: [403, { error: { details: [{ reason: "SERVICE_DISABLED" }] } }] }, /pas activée/],
  ["API non activée, ancien format", { gmail: [403, { error: { errors: [{ reason: "accessNotConfigured" }] } }] }, /pas activée/],
  ["Gmail en panne", { gmail: [500, {}] }, /pas répondu/],
]) test(`Gmail : ${name}`, async () => {
  const { res } = await withGmail(answers, () => go("", { cookie: session() }));
  assert.equal(res.status, 200);
  assert.match(await res.text(), expected);
});

test("la vérification de Gmail ne modifie rien et ne montre aucun jeton", async () => {
  const { res, calls } = await withGmail({}, () => go("", { cookie: session() }));
  const gmail = calls.filter((c) => c.url.includes("gmail.googleapis.com"));
  assert.equal(gmail.length, 2);
  assert.ok(gmail.every((c) => c.method === "GET"));
  assert.doesNotMatch((await res.text()) + JSON.stringify([...res.headers]), /a-secret|r-secret/);
});

test("le chiffrement rend le contenu d'origine", () => {
  assert.equal(unseal(OK.SCRIBE_SECRET, "x", seal(OK.SCRIBE_SECRET, "x", { a: "é" }, 60)).a, "é");
});
