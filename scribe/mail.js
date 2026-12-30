// Lire et fabriquer des mails.
export const ADDRESS = /^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/;

export const header = (message, name) =>
  message.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

const parts = (p) => (p ? [p, ...(p.parts ?? []).flatMap(parts)] : []);
const find = (payload, type) => {
  const part = parts(payload).find((p) => p.mimeType === type && p.body?.data && !p.filename);
  return part && Buffer.from(part.body.data, "base64url").toString("utf8");
};

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const fromHtml = (html) =>
  html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br[^>]*>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (_, n) => (n < 0x110000 ? String.fromCodePoint(n) : ""))
    .replace(/&(\w+);/g, (all, n) => ENTITIES[n] ?? all)
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*\n\s*/g, "\n\n")
    .trim();

export const textOf = (message) =>
  find(message.payload, "text/plain") ?? fromHtml(find(message.payload, "text/html") ?? "");

// Un en-tête ne tient que sur une ligne : aucun retour à la ligne ne doit passer.
const oneLine = (v) => String(v).replace(/[\r\n\0]+/g, " ").trim();

// Découpe entre les caractères, 39 octets au plus par morceau encodé.
function encodeWord(text) {
  if (/^[\x20-\x7e]*$/.test(text) && text.length < 70) return text;
  const words = [""];
  for (const ch of text) {
    if (Buffer.byteLength(words.at(-1) + ch) > 39) words.push("");
    words[words.length - 1] += ch;
  }
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString("base64")}?=`).join("\r\n ");
}

export function buildRaw({ to = [], cc = [], subject, text, replyTo, references }) {
  const lines = [
    to.length && `To: ${to.map(oneLine).join(",\r\n ")}`,
    cc.length && `Cc: ${cc.map(oneLine).join(",\r\n ")}`,
    `Subject: ${encodeWord(oneLine(subject))}`,
    replyTo && `In-Reply-To: ${oneLine(replyTo)}`,
    replyTo && `References: ${oneLine(`${references ?? ""} ${replyTo}`).split(/\s+/).join("\r\n ")}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(text.replace(/\r?\n/g, "\r\n")).toString("base64").replace(/.{76}/g, "$&\r\n"),
  ];
  return Buffer.from(lines.filter((l) => l || l === "").join("\r\n")).toString("base64url");
}
