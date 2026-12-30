// Connexion à Scribe : un seul compte Google autorisé, session signée dans un cookie.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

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

const mac = (secret, purpose, data) =>
  createHmac("sha256", secret).update(`${purpose}.${data}`).digest();

export function seal(secret, purpose, payload, seconds) {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const data = Buffer.from(JSON.stringify({ ...payload, exp })).toString("base64url");
  return `${data}.${mac(secret, purpose, data).toString("base64url")}`;
}

export function unseal(secret, purpose, token) {
  const [data, sig, extra] = String(token ?? "").split(".");
  if (!data || !sig || extra !== undefined) return null;
  const given = Buffer.from(sig, "base64url");
  const wanted = mac(secret, purpose, data);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
  try {
    const p = JSON.parse(Buffer.from(data, "base64url").toString());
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
export function isOwner(request, c) {
  const s = unseal(c.secret, "session", readCookie(request, SESSION));
  return s?.email === c.email;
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
    scope: "openid email",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return { url: url.href, cookie: cookie(FLOW, seal(c.secret, "flow", flow, FLOW_S), FLOW_S) };
}

// Rend le cookie de session, ou null si quoi que ce soit ne correspond pas.
export async function finishLogin(request, c) {
  const flow = unseal(c.secret, "flow", readCookie(request, FLOW));
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  if (!flow || !code || params.get("state") !== flow.state) return null;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: c.clientId,
      client_secret: c.clientSecret,
      code,
      code_verifier: flow.verifier,
      grant_type: "authorization_code",
      redirect_uri: callbackUrl(c),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;

  // Le jeton vient directement de Google en HTTPS : sa signature n'a pas à être revérifiée.
  const { id_token } = await res.json();
  const id = JSON.parse(Buffer.from(id_token.split(".")[1], "base64url").toString());
  const ok =
    ["https://accounts.google.com", "accounts.google.com"].includes(id.iss) &&
    id.aud === c.clientId &&
    id.exp > Date.now() / 1000 &&
    id.nonce === flow.nonce &&
    id.email_verified === true &&
    id.email?.toLowerCase() === c.email;
  return ok ? cookie(SESSION, seal(c.secret, "session", { email: c.email }, SESSION_S), SESSION_S) : null;
}
