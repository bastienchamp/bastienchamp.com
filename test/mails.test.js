import test from "node:test";
import assert from "node:assert/strict";
import scribe from "../api/scribe.js";
import { seal, SESSION } from "../scribe/auth.js";
import { ADDRESS, buildRaw, textOf } from "../scribe/mail.js";
import { applyChange, PROPOSALS, TRACKING } from "../scribe/memory.js";
import { fakeGmail, message, parse } from "./fake-gmail.js";

const O = "https://www.example.test";
Object.assign(process.env, { GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "cs", SCRIBE_EMAIL: "owner@example.com", SCRIBE_SECRET: "x".repeat(40), SCRIBE_ORIGIN: O });
const cookie = `${SESSION}=${seal(process.env.SCRIBE_SECRET, "session", { email: "owner@example.com", refresh: "r-secret" }, 600)}`;

async function call(box, route, body, origin = O) {
  const real = globalThis.fetch;
  globalThis.fetch = box.fetch;
  try {
    const res = await scribe.fetch(new Request(`${O}/api/scribe?route=${route}`, { method: body ? "POST" : "GET", headers: { cookie, ...(body && { origin }) }, body: body && JSON.stringify(body) }));
    const text = await res.text();
    assert.doesNotMatch(text, /a-secret|r-secret/);
    assert.match(res.headers.get("cache-control"), /no-store/);
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json };
  } finally { globalThis.fetch = real; }
}
const mailbox = () => {
  const box = fakeGmail({ threads: { t1: [message("m1", "Camille <camille@example.com>", "Un café à Noël ?", "Jeudi, ça te va ?")] } });
  box.addDraft("Un brouillon à moi", "bonjour");
  box.addDraft(PROPOSALS, { dernier_passage: "2026-12-30T16:00:00+01:00", mails: [{ threadId: "t1", messageId: "m1", texte: "Oui" }] });
  return box;
};
const good = { fil: "t1", message: "m1", to: ["camille@example.com"], cc: [], texte: "Oui, jeudi me va très bien.\nÀ bientôt" };

test("lit les propositions sans rien modifier", async () => {
  const box = mailbox(), { status, json } = await call(box, "data");
  assert.equal(status, 200);
  assert.equal(json.propositions.mails[0].messageId, "m1");
  assert.deepEqual(json.etat, {});
  assert.ok(box.calls.every((c) => c.startsWith("GET")));
});

test("envoie dans le bon fil, puis efface le contenu du suivi", async () => {
  const box = mailbox();
  await call(box, "suivi", { fil: "t1", message: "m1", texte: "brouillon privé" });
  assert.equal(box.draft(TRACKING).mails.t1.texte, "brouillon privé");
  const { status } = await call(box, "envoyer", good);
  assert.equal(status, 200);
  const [mail] = box.sent, h = Object.fromEntries(mail.payload.headers.map((x) => [x.name, x.value]));
  assert.equal(mail.threadId, "t1");
  assert.equal(h.To, "camille@example.com");
  assert.equal(h.Subject, "Re: Un café à Noël ?");
  assert.equal(h["In-Reply-To"], "<m1@x>");
  assert.equal(mail.text, "Oui, jeudi me va très bien.\r\nÀ bientôt");
  assert.deepEqual(Object.keys(box.draft(TRACKING).mails.t1).sort(), ["maj", "message", "statut"]);
});

test("jamais deux envois pour le même mail", async () => {
  const box = mailbox();
  await call(box, "envoyer", good);
  const { status, json } = await call(box, "envoyer", good);
  assert.deepEqual([status, json.erreur, box.sent.length], [409, "changed", 1]);
});

test("un fil qui a bougé bloque l'envoi, pas un brouillon ni la corbeille", async () => {
  const box = mailbox();
  box.threads.t1.push(message("m2", "me", "x", "x", { date: 5, labels: ["DRAFT"] }), message("m3", "z", "x", "x", { date: 6, labels: ["TRASH"] }));
  assert.equal((await call(box, "envoyer", good)).status, 200);
  const other = mailbox();
  other.threads.t1.push(message("m2", "Camille", "x", "En fait non", { date: 9 }));
  assert.equal((await call(other, "envoyer", good)).json.erreur, "changed");
  assert.equal(other.sent.length, 0);
});

for (const [name, patch] of [
  ["blanc à compléter", { texte: "À [heure] ?" }], ["lien abîmé", { texte: "Voir https://www.google.com/url?q=http://x" }], ["texte vide", { texte: "  " }], ["sans destinataire", { to: [] }],
  ["adresse fausse", { to: ["camille"] }], ["en-tête glissé dans l'adresse", { to: ["a@example.com\r\nBcc: z@example.com"] }],
  ["deux adresses en une", { to: ["a@example.com,z@example.com"] }], ["copie fausse", { cc: ["x"] }], ["type inattendu", { to: "a@example.com" }],
  ["fil inventé", { fil: "../drafts" }],
]) test(`rien ne part : ${name}`, async () => {
  const box = mailbox(), { status } = await call(box, "envoyer", { ...good, ...patch });
  assert.equal(status, 400);
  assert.equal(box.sent.length, 0);
});

test("rien ne part depuis un autre site", async () => {
  const box = mailbox();
  assert.equal((await call(box, "envoyer", good, "https://evil.test")).status, 403);
  assert.equal(box.calls.length, 0);
});

test("issue incertaine ou refus de Gmail : la page le sait", async () => {
  const box = mailbox();
  box.fail["POST messages/send"] = [500];
  assert.equal((await call(box, "envoyer", good)).json.erreur, "unsure");
  box.fail["POST messages/send"] = [400];
  assert.equal((await call(box, "envoyer", good)).json.erreur, "refused");
  assert.equal(box.draft(TRACKING), undefined);
});

test("un envoi réussi reste un succès si le suivi échoue", async () => {
  const box = mailbox();
  box.fail["POST drafts"] = [500];
  assert.equal((await call(box, "envoyer", good)).status, 200);
  assert.equal(box.sent.length, 1);
});

test("un brouillon illisible n'est jamais remplacé", async () => {
  const box = mailbox(), id = box.addDraft(TRACKING, "{ cassé");
  assert.equal((await call(box, "suivi", { fil: "t1", message: "m1", statut: "ignore" })).json.erreur, "unreadable");
  assert.ok(box.calls.every((c) => c.startsWith("GET")));
  assert.ok(box.drafts[id]);
});

test("le site n'écrit que son propre brouillon", async () => {
  const box = mailbox(), before = JSON.stringify([box.drafts.d1, box.drafts.d2]);
  const a = await call(box, "suivi", { fil: "t1", message: "m1", statut: "ignore" });
  await call(box, "suivi", { consignes: "Rien d’agenda", suivi: a.json.suivi });
  await call(box, "suivi", { fil: "t1", message: "m1", statut: "nouveau", suivi: "d1" });
  assert.equal(JSON.stringify([box.drafts.d1, box.drafts.d2]), before);
  assert.equal(Object.keys(box.drafts).length, 3);
  assert.equal(box.draft(TRACKING).consignes, "Rien d’agenda");
});

test("suivi : nouveau message, demande, ménage, valeurs refusées", () => {
  const day = 24 * 3600 * 1000, now = new Date("2026-12-30T12:00:00Z");
  let d = applyChange({}, { fil: "a", message: "1", texte: "x" }, now);
  d = applyChange(d, { fil: "a", message: "2", demande: "plus drôle" }, now);
  assert.equal(d.mails.a.texte, undefined);
  assert.deepEqual(d.mails.a.demande, { id: now.toISOString(), texte: "plus drôle" });
  d = applyChange(d, { fil: "b", message: "1", statut: "ignore" }, now);
  assert.ok(applyChange(d, { fil: "c", message: "1", statut: "fait" }, new Date(+now + 29 * day)).mails.b);
  assert.ok(!applyChange(d, { fil: "c", message: "1", statut: "fait" }, new Date(+now + 31 * day)).mails.b);
  for (const bad of [{ statut: "envoi" }, { texte: 3 }, { to: "x" }, { fil: "__ proto" }]) assert.throws(() => applyChange({}, { fil: "a", message: "1", ...bad }));
});

test("mail d'origine : texte brut, ou HTML nettoyé", async () => {
  const box = mailbox();
  box.threads.t2 = [message("h1", "x", "x", "<style>p{}</style><p>Bonjour &amp; merci</p><script>alert(1)</script><p>&eacute;t&#233;</p>", { type: "text/html" })];
  assert.equal((await call(box, "mail&fil=t1&message=m1")).json.texte, "Jeudi, ça te va ?");
  const { texte } = (await call(box, "mail&fil=t2&message=h1")).json;
  assert.match(texte, /Bonjour & merci/);
  assert.doesNotMatch(texte, /alert|<|p\{/);
  assert.equal((await call(box, "mail&fil=inconnu")).status, 404);
});

test("accès expiré, API coupée, route inconnue", async () => {
  const box = mailbox();
  box.fail.drafts = [403, { error: { details: [{ reason: "SERVICE_DISABLED" }] } }];
  assert.equal((await call(box, "data")).json.erreur, "disabled");
  box.fail = { token: "invalid_grant" };
  assert.deepEqual(await call(box, "data"), { status: 401, json: { erreur: "expired" } });
  assert.equal((await call(box, "autre")).status, 404);
});

test("un objet long et accentué revient intact, sur des lignes courtes", () => {
  const subject = "Été à Saint-Domingue 🌴 ".repeat(8).trim(), text = "é".repeat(500);
  const raw = buildRaw({ to: ["a@example.com"], subject: `${subject}\r\nBcc: z@example.com`, text });
  const lines = Buffer.from(raw, "base64url").toString().split("\r\n");
  assert.ok(lines.every((l) => l.length <= 78));
  assert.ok(!lines.some((l) => /^bcc/i.test(l)));
  const mail = parse(raw);
  assert.equal(mail.text, text);
  assert.ok(mail.payload.headers.find((h) => h.name === "Subject").value.startsWith(subject));
  assert.ok(ADDRESS.test("prenom.nom+x@mail.example.com"));
  assert.equal(textOf({ payload: mail.payload }), text);
});

test("les liens transformés par Gmail sont rétablis", async () => {
  const box = fakeGmail(), wrap = (u) => `https://www.google.com/url?q=${u}&source=gmail&ust=1798738035883000&sa=E`;
  const texte = `${wrap("http://example.com")}. https://${wrap("http://www.example.com/in/a-b/")}\n${wrap("https://example.com/?a%3Db")} ${wrap("http://x%22y")}`;
  box.addDraft(PROPOSALS, { mails: [{ texte }] });
  const { json } = await call(box, "data");
  assert.equal(json.propositions.mails[0].texte, `example.com. https://www.example.com/in/a-b/\nhttps://example.com/?a=b ${wrap("http://x%22y")}`);
  const escaped = fakeGmail();
  escaped.addDraft(PROPOSALS, '{"mails":[{"texte":"Voir {{www|example|com/in/a-b/}}\\nBastien"}]}');
  assert.equal((await call(escaped, "data")).json.propositions.mails[0].texte, "Voir https://www.example.com/in/a-b/\nBastien");
});
