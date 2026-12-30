// La mémoire de Scribe : deux brouillons Gmail sans destinataire, aucune base de données.
// Chacun n'a qu'un auteur, donc le site et l'agent ne peuvent pas s'écraser l'un l'autre.
import { Problem } from "./google.js";
import { buildRaw, header, textOf } from "./mail.js";

export const PROPOSALS = "Scribe propositions - ne pas envoyer"; // écrit par l'agent
export const TRACKING = "Scribe suivi - ne pas envoyer"; // écrit par le site

const DONE = ["envoye", "ignore", "fait"];
const KEEP_MS = 30 * 24 * 3600 * 1000;

// Le connecteur Gmail de l'agent remplace les liens par des redirections Google. L'agent écrit donc
// {{www|exemple|com/page}} pour https://www.exemple.com/page ; un lien oublié est rétabli quand c'est possible.
const REDIRECT = /https:\/\/www\.google\.com\/url\?q=(?:http:\/\/)?([^\s"&\\]+)&source=gmail&ust=\d+&sa=E/g;
const restoreLinks = (text) =>
  text.replace(REDIRECT, (all, link) => {
    try {
      const url = decodeURIComponent(link);
      return /["\\\s]/.test(url) ? all : url;
    } catch {
      return all;
    }
  }).replace(/\{\{([^{}"\\\s]+)\}\}/g, (_, link) => `https://${link.replaceAll("|", ".")}`);

export async function readDraft(api, subject, knownId) {
  const open = async (id) => {
    const draft = await api(`drafts/${id}?format=full`);
    if (header(draft.message, "Subject") !== subject) return null;
    const text = restoreLinks(textOf(draft.message));
    try {
      return { id, data: JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) };
    } catch {
      throw new Problem("unreadable"); // surtout ne pas le remplacer
    }
  };
  if (/^[\w-]+$/.test(knownId ?? "")) {
    const known = await open(knownId).catch((e) => {
      if (e.code === "missing") return null;
      throw e;
    });
    if (known) return known;
  }
  const { drafts = [] } = await api(`drafts?maxResults=10&q=${encodeURIComponent(`subject:"${subject}"`)}`);
  for (const { id } of drafts) {
    const found = await open(id);
    if (found) return found;
  }
  return { id: null, data: {} };
}

async function writeTracking(api, id, data) {
  const message = { raw: buildRaw({ subject: TRACKING, text: JSON.stringify(data, null, 1) }) };
  const saved = await api(id ? `drafts/${id}` : "drafts", { message }, id ? "PUT" : "POST");
  return saved.id;
}

const text = (v, max) => {
  if (typeof v !== "string" || v.length > max) throw new Problem("invalid", 400);
  return v;
};
const list = (v) => {
  if (!Array.isArray(v) || v.length > 50) throw new Problem("invalid", 400);
  return v.map((a) => text(a, 320));
};

// Change le suivi d'un mail. Un mail traité ne garde aucun contenu.
export function applyChange(data, change, now = new Date()) {
  const fil = text(change.fil, 64), message = text(change.message, 64);
  if (!/^[\w-]+$/.test(fil) || !/^[\w-]+$/.test(message)) throw new Problem("invalid", 400);
  const maj = now.toISOString();
  const mails = Object.fromEntries(
    Object.entries(data.mails ?? {}).filter(([, m]) => !DONE.includes(m.statut) || now - new Date(m.maj) < KEEP_MS)
  );
  const before = mails[fil]?.message === message ? mails[fil] : {};
  const next = { ...before, message, maj };
  if ("statut" in change) {
    if (!["nouveau", "plus_tard", ...DONE].includes(change.statut)) throw new Problem("invalid", 400);
    next.statut = change.statut;
  }
  if ("reporte_a" in change) next.reporte_a = text(change.reporte_a, 40);
  if ("texte" in change) {
    next.texte = text(change.texte, 20_000);
    next.texte_maj = maj;
  }
  if ("to" in change) next.to = list(change.to);
  if ("cc" in change) next.cc = list(change.cc);
  if ("demande" in change) next.demande = { id: maj, texte: text(change.demande, 2_000) };
  mails[fil] = DONE.includes(next.statut) ? { message, statut: next.statut, maj } : next;
  return { ...data, mails };
}

export async function track(api, change) {
  const { id, data } = await readDraft(api, TRACKING, change.suivi);
  const next =
    "consignes" in change ? { ...data, consignes: text(change.consignes, 5_000) } : applyChange(data, change);
  return { suivi: await writeTracking(api, id, next), data: next };
}
