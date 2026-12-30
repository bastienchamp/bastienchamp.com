// Échanges avec Google : jetons et Gmail.
export const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly", // lire les mails
  "https://www.googleapis.com/auth/gmail.compose", // gérer les brouillons et envoyer
];

const wait = () => AbortSignal.timeout(10_000);

async function token(c, params) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...params }),
    signal: wait(),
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

// Vérifie l'accès à Gmail sans rien lire du contenu ni rien modifier.
// Rend "ok", "expired" (se reconnecter), "disabled" (API non activée) ou "error".
export async function checkGmail(c, refresh) {
  const { ok, body } = await token(c, { grant_type: "refresh_token", refresh_token: refresh });
  if (!ok) return body.error === "invalid_grant" ? "expired" : "error";

  const read = (path) =>
    fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
      headers: { Authorization: `Bearer ${body.access_token}` },
      signal: wait(),
    });
  for (const res of await Promise.all([read("profile?fields=historyId"), read("drafts?maxResults=1&fields=resultSizeEstimate")])) {
    if (res.ok) continue;
    const { error } = await res.json().catch(() => ({}));
    const reason = error?.details?.find((d) => d.reason)?.reason ?? error?.errors?.[0]?.reason;
    console.error("gmail", res.status, reason);
    return ["SERVICE_DISABLED", "accessNotConfigured"].includes(reason) ? "disabled" : "error";
  }
  return "ok";
}
