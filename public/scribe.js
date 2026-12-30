// L'écran de Scribe. Tout texte venu d'un mail passe par textContent, jamais par du HTML.
const $ = (id) => document.getElementById(id);
const FIELDS = ["to", "cc", "texte"];
const MESSAGES = {
  disabled: "Gmail API n’est pas activée dans ton projet Google.",
  unreadable: "Un brouillon de Scribe dans Gmail est illisible. Rien n’a été modifié.",
  invalid: "Vérifie les adresses et le texte : quelque chose n’est pas valide.",
  changed: "Rien n’est parti : ce fil a un message plus récent. Regarde-le dans Gmail.",
  refused: "Rien n’a été fait : Gmail a refusé.",
  missing: "Ce mail n’est plus dans Gmail.",
  unsure: "Envoi non confirmé. Regarde tes messages envoyés dans Gmail avant de recommencer.",
};

let mails = [], data = {}, suivi = null, open = null, dirty = false, timer, previous = null, busy = false, undo = null;
let queue = Promise.resolve();

const say = (message, action = null) => {
  $("avis-texte").textContent = message;
  undo = action;
  $("annuler").hidden = !action;
};
const explain = (e) => MESSAGES[e.code] ?? "Gmail n’a pas répondu. Réessaie dans un instant.";
const addresses = (v) => v.split(/[,;\s]+/).filter(Boolean);
const when = (v) => {
  const d = new Date(v);
  return isNaN(d) ? "" : d.toLocaleString("fr-FR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
};

async function call(route, body) {
  const res = await fetch(`/scribe/${route}`, body && {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (res.status === 401) {
    $("etat").textContent = "Ta connexion a expiré. ";
    const a = document.createElement("a");
    a.href = "/scribe/login";
    a.textContent = "Se reconnecter";
    a.className = "lien";
    $("etat").append(a);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(), { code: json.erreur ?? (res.status === 401 ? "expired" : "gmail") });
  return json;
}

// Une seule écriture à la fois, pour qu'aucune n'en écrase une autre.
function save(route, body) {
  const next = queue.catch(() => {}).then(async () => {
    const r = await call(route, { ...body, suivi });
    if (r.suivi) { suivi = r.suivi; data.etat = r.data; merge(); }
    return r;
  });
  queue = next;
  return next;
}
const change = (m, patch) => save("suivi", { fil: m.threadId, message: m.messageId, ...patch });

// Réunit les propositions de l'agent et ce que tu en as fait.
function merge() {
  const tracked = data.etat?.mails ?? {};
  mails = (data.propositions?.mails ?? []).map((p) => {
    const t = tracked[p.threadId]?.message === p.messageId ? tracked[p.threadId] : {};
    const answered = t.demande && t.demande.id === p.demande_traitee;
    return {
      ...p, statut: t.statut ?? "nouveau", reporte_a: t.reporte_a,
      attente: t.demande && !answered,
      to: t.to ?? p.to ?? [], cc: t.cc ?? p.cc ?? [],
      // Après une réécriture demandée, c'est le nouveau texte qui compte.
      texte: (answered && !(t.texte_maj > t.demande.id) ? p.texte : t.texte) ?? p.texte ?? "",
    };
  });
}
const later = (m) => m.statut === "plus_tard" && new Date(m.reporte_a) > new Date();
const active = (m) => m.statut === "nouveau" || (m.statut === "plus_tard" && !later(m));
const current = () => mails.find((m) => m.threadId === open);

function row(m) {
  const b = document.createElement("button");
  b.className = "mail";
  b.dataset.fil = m.threadId;
  b.setAttribute("aria-current", m.threadId === open);
  const note = later(m) ? `revient le ${when(m.reporte_a)}` : m.attente ? "Scribe réécrit" : m.echeance ? `échéance : ${m.echeance}` : m.engage ? "t’engage" : "";
  for (const [tag, text, cls] of [["b", m.de || "Sans nom"], ["span", m.titre || m.sujet || ""], ["span", note, "note"]]) {
    if (!text) continue;
    const el = document.createElement(tag);
    el.textContent = text;
    if (cls) el.className = cls;
    b.append(el);
  }
  b.onclick = () => show(m.threadId, true);
  return b;
}

function draw() {
  const now = mails.filter(active).sort((a, b) => String(b.recu).localeCompare(String(a.recu)));
  const postponed = mails.filter(later);
  if (open && ![...now, ...postponed].some((m) => m.threadId === open)) close();
  if (!open && now.length && innerWidth > 720) show(now[0].threadId);
  $("mails").replaceChildren(...now.map(row));
  $("reportes").replaceChildren(...postponed.map(row));
  $("voir-reportes").hidden = !postponed.length;
  $("voir-reportes").textContent = `reportés (${postponed.length})`;
  $("vide").hidden = now.length > 0 || !!open;
  $("vide-texte").textContent = data.propositions?.dernier_passage
    ? "Les mails qui comptent arriveront ici." : "Scribe n’a encore rien déposé ici.";
  $("boite").hidden = !now.length && !postponed.length;
  $("fiche").hidden = !open;
}
function close() {
  open = null; dirty = false; clearTimeout(timer);
  $("boite").classList.remove("ouvert");
  document.body.classList.remove("ouvert");
}

function show(id, clicked = false) {
  if (busy) return;
  flush();
  open = id; previous = null;
  const m = current();
  $("de").textContent = m.de || "Sans nom";
  $("sujet").textContent = [m.sujet, when(m.recu)].filter(Boolean).join(" · ");
  $("resume").textContent = m.resume ?? "";
  $("alerte").textContent = m.engage ? "Cette réponse t’engage : la décision est à toi." : "";
  $("to").value = m.to.join(", ");
  $("cc").value = m.cc.join(", ");
  $("texte").value = m.texte;
  $("traduction").textContent = m.traduction ? `Traduction du brouillon : ${m.traduction}` : "";
  $("demande").value = "";
  $("reponse").hidden = $("envoyer").hidden = m.type === "action";
  $("fait").hidden = m.type !== "action";
  $("court").hidden = !m.court;
  $("chaleureux").hidden = !m.chaleureux;
  $("precedent").hidden = $("origine").hidden = $("confirmer").hidden = true;
  $("actions").hidden = false;
  $("voir-origine").textContent = "voir le mail d’origine";
  $("voir-origine").setAttribute("aria-expanded", "false");
  $("boite").classList.toggle("ouvert", clicked);
  document.body.classList.toggle("ouvert", clicked);
  if (clicked) {
    say("");
    draw();
    if (innerWidth <= 720) { scrollTo(0, 0); $("de").focus(); }
  }
}

// Enregistre ce que tu modifies, une seconde après la dernière frappe.
function flush() {
  clearTimeout(timer);
  const m = current();
  if (!dirty || !m) return;
  dirty = false;
  const patch = { to: addresses($("to").value), cc: addresses($("cc").value), texte: $("texte").value };
  Object.assign(m, patch);
  change(m, patch).catch((e) => { if (open === m.threadId) dirty = true; say(`Ta modification n’est pas enregistrée. ${explain(e)}`); });
}
const edited = () => { dirty = true; clearTimeout(timer); timer = setTimeout(flush, 1000); };
for (const f of FIELDS) $(f).addEventListener("input", edited);

function replaceText(text) {
  previous = $("texte").value;
  $("texte").value = text;
  $("traduction").textContent = "";
  $("precedent").hidden = false;
  edited();
}
$("court").onclick = () => replaceText(current().court);
$("chaleureux").onclick = () => replaceText(current().chaleureux);
$("precedent").onclick = () => replaceText(previous);

const lock = (on) => {
  busy = on;
  for (const el of document.querySelectorAll("#fiche button, #fiche input, #fiche textarea, .mail")) el.disabled = on;
};

$("demander").onsubmit = async (event) => {
  event.preventDefault();
  const demande = $("demande").value.trim(), m = current();
  if (!demande) return say("Écris d’abord ce que Scribe doit changer.");
  clearTimeout(timer); dirty = false;
  lock(true);
  try {
    await change(m, { demande, to: addresses($("to").value), cc: addresses($("cc").value), texte: $("texte").value });
    $("demande").value = "";
    say("C’est noté. Scribe réécrira ce mail à son prochain passage.");
  } catch (e) { say(`Ta demande n’est pas enregistrée. ${explain(e)}`); }
  lock(false); draw();
};

$("voir-origine").onclick = async () => {
  const box = $("origine"), m = current(), button = $("voir-origine");
  const toggle = (shown) => {
    box.hidden = !shown;
    button.textContent = shown ? "masquer le mail d’origine" : "voir le mail d’origine";
    button.setAttribute("aria-expanded", shown);
  };
  if (!box.hidden) return toggle(false);
  button.textContent = "ouverture…";
  try {
    const r = await call(`mail?fil=${encodeURIComponent(m.threadId)}&message=${encodeURIComponent(m.messageId)}`);
    if (open !== m.threadId) return;
    const from = document.createElement("p"), text = document.createElement("pre");
    from.className = "discret";
    from.textContent = `${r.de} · ${when(r.date)}`;
    text.textContent = r.texte || "Ce mail ne contient pas de texte.";
    box.replaceChildren(from, text);
    toggle(true);
  } catch (e) { toggle(false); say(explain(e)); }
};

$("envoyer").onclick = () => {
  const m = current(), to = addresses($("to").value), cc = addresses($("cc").value), text = $("texte").value.trim();
  const wrong = [...to, ...cc].find((a) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a));
  if (!to.length) return say("Il manque un destinataire.");
  if (wrong) return say(`Adresse à corriger : ${wrong}`);
  if (!text) return say("Le message est vide.");
  if (/\[[^\]]*\]/.test(text)) return say("Il reste un blanc entre crochets à compléter.");
  flush(); say("");
  $("confirmer-qui").replaceChildren(...[["à", to.join(", ")], ["copie", cc.join(", ")], ["objet", m.sujet]].filter(([, v]) => v).flatMap(([k, v]) => {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = k; dd.textContent = v;
    return [dt, dd];
  }));
  $("confirmer-texte").textContent = text;
  lock(true);
  $("oui").disabled = $("non").disabled = false;
  $("actions").hidden = true;
  $("confirmer").hidden = false;
  $("confirmer-titre").focus();
};
const backToEdit = () => { lock(false); $("confirmer").hidden = true; $("actions").hidden = false; };
$("non").onclick = () => { backToEdit(); $("texte").focus(); };
$("oui").onclick = async () => {
  const m = current(), to = addresses($("to").value), cc = addresses($("cc").value);
  $("oui").disabled = $("non").disabled = true;
  say("Envoi en cours…");
  try {
    await save("envoyer", { fil: m.threadId, message: m.messageId, to, cc, texte: $("confirmer-texte").textContent });
    current().statut = "envoye";
    backToEdit(); close(); draw();
    say(`Mail envoyé à ${to.join(", ")}.`);
  } catch (e) {
    backToEdit();
    // Sans code connu, on ne sait pas si le mail est parti.
    say(e.code === "gmail" || !e.code ? MESSAGES.unsure : explain(e));
  }
};

async function settle(patch, message) {
  const m = current();
  clearTimeout(timer);
  const copy = { to: addresses($("to").value), cc: addresses($("cc").value), texte: $("texte").value };
  dirty = false;
  lock(true);
  try {
    await change(m, { ...patch, ...copy });
    lock(false); close(); draw();
    say(message, () => change(m, { statut: "nouveau", ...copy }));
  } catch (e) { lock(false); say(`Rien n’a changé. ${explain(e)}`); }
}
$("ignorer").onclick = () => settle({ statut: "ignore" }, "Mail ignoré.");
$("fait").onclick = () => settle({ statut: "fait" }, "C’est noté.");
$("plus-tard").onclick = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  settle({ statut: "plus_tard", reporte_a: d.toISOString() }, "Il reviendra demain à 8 h.");
};
$("annuler").onclick = async () => {
  const action = undo;
  say("Annulation…");
  try { await action(); draw(); say("Annulé."); } catch (e) { say(`L’annulation a échoué. ${explain(e)}`); }
};

$("voir-reportes").onclick = () => {
  $("reportes").hidden = !$("reportes").hidden;
  $("voir-reportes").setAttribute("aria-expanded", !$("reportes").hidden);
};
$("retour").onclick = () => { if (busy) return; flush(); close(); draw(); };
$("garder").onclick = async () => {
  try { await save("suivi", { consignes: $("consignes").value }); say("Consignes enregistrées."); }
  catch (e) { say(`Consignes non enregistrées. ${explain(e)}`); }
};
addEventListener("beforeunload", (e) => { if (dirty) { flush(); e.preventDefault(); } });

async function load() {
  try {
    data = await call("data");
    suivi = data.suivi;
    merge();
    if (document.activeElement !== $("consignes")) $("consignes").value = data.etat?.consignes ?? "";
    const last = data.propositions?.dernier_passage;
    $("etat").textContent = last ? `dernier passage : ${when(last)}` : "aucun passage pour l’instant";
    draw();
  } catch (e) { if (e.code !== "expired") $("etat").textContent = explain(e); }
}
// Recharge quand tu reviens sur la page, sauf si tu es en train d'écrire.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !dirty && !busy && !$("fiche").contains(document.activeElement)) load();
});
load();
