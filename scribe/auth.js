// Connexion à Scribe : un seul compte Google autorisé, session chiffrée dans un cookie.
// La session contient l'accès Gmail. Rien n'est gardé sur le serveur.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { exchangeCode, SCOPES } from "./google.js";

export const SESSION = "__Host-scribe";
export const FLOW = "__Host-scribe-login";
const SESSION_S = 14 * 24 * 3600;
const FLOW_S = 10 * 60;

// Sans configuration complète, tout reste fermé.
export function config(env = process.env) {
  const c = {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    email: env.SCRIBE_EMAIL?.trim().toLowerCase(),
    secret: env.SCRIBE_SECRET,
    origin: env.SCRIBE_ORIGIN,
  };
  if (Object.values(c).some((v) => !v) || c.secret.length < 32) return null;
  return c;
}

// Une clé différente par usage : un jeton de connexion ne peut pas servir de session.
const keyFor = (secret, purpose) => Buffer.from(hkdfSync("sha256", secret, "scribe", purpose, 32));

export function seal(secret, purpose, payload, seconds) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const iv = randomBytes(12);
  const box = createCipheriv("aes-256-gcm", keyFor(secret, purpose), iv);
  const data = Buffer.concat([box.update(JSON.stringify({ ...payload, exp })), box.final()]);
  return Buffer.concat([iv, box.getAuthTag(), data]).toString("base64url");
}

export function unseal(secret, purpose, token) {
  try {
    const raw = Buffer.from(token, "base64url");
    const box = createDecipheriv("aes-256-gcm", keyFor(secret, purpose), raw.subarray(0, 12), { authTagLength: 16 });
    box.setAuthTag(raw.subarray(12, 28));
    const p = JSON.parse(Buffer.concat([box.update(raw.subarray(28)), box.final()]).toString());
    return p.exp > Date.now() / 1000 ? p : null;
  } catch {
    return null;
  }
}

export function readCookie(request, name) {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export const cookie = (name, value, seconds) =>
  `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;

// L'adresse est revérifiée à chaque requête : changer SCRIBE_EMAIL ferme les anciennes sessions.
export function readSession(request, c) {
  const s = unseal(c.secret, "session", readCookie(request, SESSION));
  return s?.email === c.email && s.refresh ? s : null;
}

// À appeler avant toute action qui modifie quelque chose.
export const sameOrigin = (request, c) => request.headers.get("origin") === c.origin;

const random = () => randomBytes(32).toString("base64url");
const callbackUrl = (c) => `${c.origin}/scribe/callback`;

export function startLogin(c) {
  const flow = { state: random(), nonce: random(), verifier: random() };
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: callbackUrl(c),
    response_type: "code",
    scope: ["openid", "email", ...SCOPES].join(" "),
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
    code_challenge_method: "S256",
    access_type: "offline",
    // Google ne redonne l'accès durable que s'il redemande l'accord.
    prompt: "consent select_account",
  });
  return { url: url.href, cookie: cookie(FLOW, seal(c.secret, "flow", flow, FLOW_S), FLOW_S) };
}

// Rend { cookie } si tout correspond, sinon { refused: raison }.
export async function finishLogin(request, c) {
  const flow = unseal(c.secret, "flow", readCookie(request, FLOW));
  const params = new URL(request.url).searchParams;
  if (!flow || params.get("state") !== flow.state) return { refused: "expired" };
  if (!params.get("code")) return { refused: "cancelled" };

  const token = await exchangeCode(c, {
    code: params.get("code"),
    code_verifier: flow.verifier,
    redirect_uri: callbackUrl(c),
  });
  if (!token) return { refused: "google" };

  // Le jeton vient directement de Google en HTTPS : sa signature n'a pas à être revérifiée.
  const id = JSON.parse(Buffer.from(token.id_token.split(".")[1], "base64url").toString());
  const valid =
    ["https://accounts.google.com", "accounts.google.com"].includes(id.iss) &&
    id.aud === c.clientId &&
    id.exp > Date.now() / 1000 &&
    id.nonce === flow.nonce;
  if (!valid) return { refused: "google" };
  if (id.email_verified !== true || id.email?.toLowerCase() !== c.email) return { refused: "account" };

  const granted = (token.scope ?? "").split(" ");
  if (!token.refresh_token || !SCOPES.every((s) => granted.includes(s))) return { refused: "scopes" };

  const session = { email: c.email, refresh: token.refresh_token };
  return { cookie: cookie(SESSION, seal(c.secret, "session", session, SESSION_S), SESSION_S) };
}
