// Ce que la page peut demander, une fois connecté.
import { openGmail, Problem } from "./google.js";
import { ADDRESS, buildRaw, header, textOf } from "./mail.js";
import { PROPOSALS, readDraft, track, TRACKING } from "./memory.js";

const ID = /^[\w-]{1,64}$/;

// Les messages réels du fil, du plus ancien au plus récent.
async function thread(api, id, query) {
  if (!ID.test(id ?? "")) throw new Problem("invalid", 400);
  const { messages = [] } = await api(`threads/${id}?${query}`);
  return messages
    .filter((m) => !m.labelIds?.some((l) => l === "DRAFT" || l === "TRASH"))
    .sort((a, b) => a.internalDate - b.internalDate);
}

async function read(api) {
  const [proposals, tracking] = await Promise.all([readDraft(api, PROPOSALS), readDraft(api, TRACKING)]);
  return { propositions: proposals.data, suivi: tracking.id, etat: tracking.data };
}

async function original(api, _, params) {
  const messages = await thread(api, params.get("fil"), "format=full");
  const m = messages.find((x) => x.id === params.get("message")) ?? messages.at(-1);
  if (!m) throw new Problem("missing", 404);
  return { de: header(m, "From"), date: new Date(Number(m.internalDate)).toISOString(), texte: textOf(m).slice(0, 50_000) };
}

async function send(api, body) {
  const { to, cc = [], texte } = body;
  const valid =
    Array.isArray(to) && to.length > 0 && Array.isArray(cc) && to.length + cc.length <= 50 &&
    [...to, ...cc].every((a) => typeof a === "string" && ADDRESS.test(a)) &&
    typeof texte === "string" && texte.trim() && texte.length <= 20_000 && !/\[[^\]]*\]/.test(texte) &&
    !/google\.com\/url\?q=|\{\{/.test(texte); // un lien abîmé ne doit jamais partir
  if (!valid) throw new Problem("invalid", 400);

  // Le mail auquel on répond doit être le dernier du fil. Cela évite aussi tout double envoi.
  const messages = await thread(
    api, body.fil,
    "format=metadata&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References"
  );
  const last = messages.at(-1);
  if (!last || last.id !== body.message) throw new Problem("changed", 409);

  const subject = header(last, "Subject");
  const raw = buildRaw({
    to, cc, text: texte,
    subject: /^\s*re\s*:/i.test(subject) ? subject : `Re: ${subject}`,
    replyTo: header(last, "Message-ID"),
    references: header(last, "References"),
  });
  try {
    await api("messages/send", { raw, threadId: body.fil });
  } catch (e) {
    throw e.code === "refused" ? e : new Problem("unsure");
  }
  // Le mail est parti : un suivi raté ne doit pas faire croire le contraire.
  return track(api, { suivi: body.suivi, fil: body.fil, message: body.message, statut: "envoye" }).catch(() => ({}));
}

const ACTIONS = {
  "GET data": read,
  "GET mail": original,
  "POST suivi": track,
  "POST envoyer": send,
};

export async function act(key, request, c, session) {
  const action = ACTIONS[key];
  if (!action) return null;
  try {
    const body = request.method === "POST" ? await request.json().catch(() => null) : {};
    if (!body || typeof body !== "object") throw new Problem("invalid", 400);
    const api = await openGmail(c, session.refresh);
    return Response.json(await action(api, body, new URL(request.url).searchParams));
  } catch (e) {
    const p = e instanceof Problem ? e : new Problem("gmail");
    if (p !== e) console.error("scribe", key, e?.name);
    return Response.json({ erreur: p.code }, { status: p.status });
  }
}
