// Un faux Gmail en mémoire, pour tester sans toucher à une vraie boîte.
const b64 = (s) => Buffer.from(s).toString("base64url");

export function parse(raw) {
  const [head, ...rest] = Buffer.from(raw, "base64url").toString().split("\r\n\r\n");
  const headers = head.replace(/\r\n[ \t]/g, " ").split("\r\n").map((l) => ({ name: l.slice(0, l.indexOf(":")), value: l.slice(l.indexOf(":") + 2) }));
  for (const h of headers) h.value = h.value.replace(/\?= =\?/g, "?==?").replace(/=\?UTF-8\?B\?(.*?)\?=/g, (_, w) => Buffer.from(w, "base64").toString());
  const text = Buffer.from(rest.join(""), "base64").toString();
  return { payload: { mimeType: "text/plain", headers, body: { data: b64(text) } }, text };
}
export const message = (id, from, subject, text, extra = {}) => ({
  id, internalDate: String(extra.date ?? 1), labelIds: extra.labels ?? ["INBOX"],
  payload: { mimeType: extra.type ?? "text/plain", headers: [["From", from], ["Subject", subject], ["Message-ID", `<${id}@x>`]].map(([name, value]) => ({ name, value })), body: { data: b64(text) } },
});

export function fakeGmail({ threads = {}, drafts = {} } = {}) {
  const box = { threads, drafts, sent: [], calls: [], fail: {} };
  let n = 0;
  box.addDraft = (subject, data) => { drafts[`d${++n}`] = message(`dm${n}`, "me", subject, typeof data === "string" ? data : JSON.stringify(data)); return `d${n}`; };
  box.draft = (subject) => {
    const m = Object.values(drafts).find((d) => d.payload.headers.some((h) => h.name === "Subject" && h.value === subject));
    return m && JSON.parse(Buffer.from(m.payload.body.data, "base64url").toString());
  };
  box.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method ?? "GET";
    if (u.pathname === "/token") return box.fail.token ? Response.json({ error: box.fail.token }, { status: 400 }) : Response.json({ access_token: "a-secret" });
    const path = u.pathname.replace("/gmail/v1/users/me/", "");
    box.calls.push(`${method} ${path}`);
    const [kind, id] = path.split("/"), body = init.body && JSON.parse(init.body);
    const failure = box.fail[`${method} ${path}`] ?? box.fail[kind];
    if (failure) return Response.json(failure[1] ?? {}, { status: failure[0] });
    if (path === "messages/send") {
      const mail = parse(body.raw);
      box.sent.push({ ...mail, threadId: body.threadId });
      threads[body.threadId].push({ id: `s${++n}`, internalDate: String(Date.now()), labelIds: ["SENT"], payload: mail.payload });
      return Response.json({ id: `s${n}` });
    }
    if (kind === "threads") return threads[id] ? Response.json({ messages: threads[id] }) : Response.json({}, { status: 404 });
    if (method !== "GET") {
      const key = id ?? `d${++n}`;
      drafts[key] = { id: `dm${++n}`, payload: parse(body.message.raw).payload };
      return Response.json({ id: key });
    }
    if (id) return drafts[id] ? Response.json({ id, message: drafts[id] }) : Response.json({}, { status: 404 });
    return Response.json({ drafts: Object.keys(drafts).map((id) => ({ id })) });
  };
  return box;
}
