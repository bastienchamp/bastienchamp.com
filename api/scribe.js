// Point d'entrée unique de Scribe. vercel.json y envoie /scribe et /scribe/*.
import { config, cookie, finishLogin, FLOW, isOwner, sameOrigin, SESSION, startLogin } from "../scribe/auth.js";
import { closedPage, homePage, loginPage } from "../scribe/pages.js";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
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

const REFUSED = "Connexion refusée. Ce compte n’a pas accès à Scribe, ou la demande a expiré.";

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
    const session = await finishLogin(request, c).catch(() => null);
    const clear = cookie(FLOW, "", 0);
    return session
      ? reply(302, null, { location: "/scribe", cookies: [session, clear] })
      : reply(403, loginPage(REFUSED), { cookies: [clear] });
  }

  // Tout ce qui suit exige d'être connecté.
  if (!isOwner(request, c)) return reply(401, loginPage());
  if (request.method !== "GET" && !sameOrigin(request, c)) return reply(403, loginPage(REFUSED));

  if (key === "GET ") return reply(200, homePage());
  if (key === "POST logout") return reply(303, null, { location: "/scribe", cookies: [cookie(SESSION, "", 0)] });
  return reply(404, homePage());
}

export default { fetch: handle };
