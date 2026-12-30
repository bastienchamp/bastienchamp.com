// Échanges avec Google : jetons et appels à Gmail.
export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly", // lire les mails
  "https://www.googleapis.com/auth/gmail.compose", // gérer les brouillons et envoyer
];

// Une erreur que la page sait expliquer. `code` est lu par public/scribe.js.
export class Problem extends Error {
  constructor(code, status = 502) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

async function token(c, params) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  // Seul le code d'erreur est noté, jamais le contenu.
  if (!res.ok) console.error("google token", res.status, body.error);
  return { ok: res.ok, body };
}

export async function exchangeCode(c, params) {
  const { ok, body } = await token(c, { grant_type: "authorization_code", ...params });
  return ok ? body : null;
}

// Ouvre Gmail pour une requête. Rend api(chemin, corps) : GET sans corps, sinon POST ou PUT.
export async function openGmail(c, refresh) {
  const { ok, body } = await token(c, { grant_type: "refresh_token", refresh_token: refresh });
  if (!ok) throw body.error === "invalid_grant" ? new Problem("expired", 401) : new Problem("gmail");

  return async function api(path, json, method = json ? "POST" : "GET") {
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
      method,
      headers: { Authorization: `Bearer ${body.access_token}`, ...(json && { "Content-Type": "application/json" }) },
      body: json && JSON.stringify(json),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return res.json();
    const { error } = await res.json().catch(() => ({}));
    const reason = error?.details?.find((d) => d.reason)?.reason ?? error?.errors?.[0]?.reason;
    console.error("gmail", res.status, reason);
    if (["SERVICE_DISABLED", "accessNotConfigured"].includes(reason)) throw new Problem("disabled");
    if (res.status === 404) throw new Problem("missing", 404);
    // Une réponse 4xx est un refus certain ; au-delà, on ne sait pas si l'action a eu lieu.
    throw new Problem(res.status < 500 ? "refused" : "gmail");
  };
}
