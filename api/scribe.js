// Point d'entrée unique de Scribe. vercel.json y envoie /scribe et /scribe/*.
import { config, cookie, finishLogin, FLOW, readSession, sameOrigin, SESSION, startLogin } from "../scribe/auth.js";
import { act } from "../scribe/actions.js";
import { closedPage, homePage, loginPage, lostPage } from "../scribe/pages.js";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "same-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

function reply(status, body, { location, cookies = [] } = {}) {
  const headers = new Headers(HEADERS);
  if (body) headers.set("Content-Type", "text/html; charset=utf-8");
  if (location) headers.set("Location", location);
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(body, { status, headers });
}

const REFUSED = {
  expired: "La demande de connexion a expiré. Recommence.",
  cancelled: "Connexion annulée.",
  account: "Ce compte n’a pas accès à Scribe.",
  scopes: "Il manque l’accès à Gmail. Recommence et coche toutes les cases demandées par Google.",
  google: "Google a refusé la connexion. Recommence dans un instant.",
  origin: "Action refusée. Recharge la page et recommence.",
};

async function handle(request) {
  const c = config();
  if (!c) return reply(503, closedPage());

  const url = new URL(request.url);
  const route = url.searchParams.get("route") ?? url.pathname.split("/scribe/")[1] ?? "";
  const key = `${request.method} ${route}`;

  if (key === "GET login") {
    const { url: location, cookie: flow } = startLogin(c);
    return reply(302, null, { location, cookies: [flow] });
  }
  if (key === "GET callback") {
    const result = await finishLogin(request, c).catch(() => ({ refused: "google" }));
    const clear = cookie(FLOW, "", 0);
    if (result.cookie) return reply(302, null, { location: "/scribe", cookies: [result.cookie, clear] });
    console.error("connexion refusée :", result.refused);
    return reply(403, loginPage(REFUSED[result.refused]), { cookies: [clear] });
  }

  // Tout ce qui suit exige d'être connecté.
  const session = readSession(request, c);
  if (!session) return reply(401, loginPage());
  if (request.method !== "GET" && !sameOrigin(request, c)) return reply(403, loginPage(REFUSED.origin));

  if (key === "GET ") return reply(200, homePage());
  if (key === "POST logout") return reply(303, null, { location: "/scribe", cookies: [cookie(SESSION, "", 0)] });

  const answer = await act(key, request, c, session);
  if (!answer) return reply(404, lostPage());
  for (const [name, value] of Object.entries(HEADERS)) answer.headers.set(name, value);
  return answer;
}

export default { fetch: handle };
