/** Turning words into texts that cost what they should, and emails that are safe to open. */

const GSM = new Set('@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà');
/** These are in the text alphabet but take two places. */
const GSM_DOUBLE = new Set('^{}\\[~]|€');
const PLAIN: Record<string, string> = { '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '−': '-', '…': '...', '•': '-' };

/** The same words in the plain text alphabet where one exists: curly quotes, dashes, and accents it lacks. */
function plain(s: string): string {
  return [...s.replace(/\s+/g, ' ').trim()].map((c) => {
    if (GSM.has(c) || GSM_DOUBLE.has(c)) return c;
    if (PLAIN[c]) return PLAIN[c];
    const bare = c.normalize('NFD').replace(/\p{M}/gu, '');
    return bare && [...bare].every((b) => GSM.has(b)) ? bare : c;
  }).join('');
}

const isGsm = (s: string) => [...s].every((c) => GSM.has(c) || GSM_DOUBLE.has(c));
const size = (s: string, gsm: boolean) => (gsm ? [...s].reduce((n, c) => n + (GSM_DOUBLE.has(c) ? 2 : 1), 0) : s.length);

/** At most two standard texts. The head is shortened to fit; the tail (a link or a phone number) is never cut. */
export function smsText(head: string, tail = ''): string {
  const h = plain(head), end = tail ? ` ${plain(tail)}` : '';
  const gsm = isGsm(h + end);
  const limit = gsm ? 306 : 134;
  if (size(h + end, gsm) <= limit) return (h + end).trim();
  let room = limit - size(`...${end}`, gsm);
  let cut = '';
  for (const c of h) {
    room -= size(c, gsm);
    if (room < 0) break;
    cut += c;
  }
  return `${cut.trimEnd()}...${end}`;
}

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export type EmailPart = { heading?: string; text?: string; list?: string[]; rows?: [string, string][]; link?: { label: string; url: string } };

const filled = (p: EmailPart) => !!(p.text?.trim() || p.list?.length || p.rows?.length || p.link);

/** The same email as HTML and as plain text. Everything passed in is escaped; parts with nothing in them are left out. */
export function emailBody(title: string, parts: EmailPart[]): { text: string; html: string } {
  const shown = parts.filter(filled);
  const lines = (s: string) => escapeHtml(s).replace(/\n/g, '<br>');
  const html = shown.map((p) => [
    p.heading ? `<h2 style="font-size:15px;margin:20px 0 4px">${escapeHtml(p.heading)}</h2>` : '',
    p.text?.trim() ? `<p style="margin:0">${lines(p.text.trim())}</p>` : '',
    p.list?.length ? `<ul style="margin:0;padding-left:20px">${p.list.map((x) => `<li>${lines(x)}</li>`).join('')}</ul>` : '',
    p.rows?.length ? `<table style="border-collapse:collapse">${p.rows.map(([k, v]) =>
      `<tr><td style="padding:2px 16px 2px 0;color:#666;vertical-align:top">${escapeHtml(k)}</td><td style="padding:2px 0">${lines(v)}</td></tr>`).join('')}</table>` : '',
    p.link ? `<p style="margin:20px 0 0"><a href="${escapeHtml(p.link.url)}">${escapeHtml(p.link.label)}</a></p>` : '',
  ].join('')).join('\n');
  const text = shown.map((p) => [
    p.heading ? p.heading.toUpperCase() : '', p.text?.trim() ?? '', ...(p.list ?? []).map((x) => `- ${x}`),
    ...(p.rows ?? []).map(([k, v]) => `${k}: ${v}`), p.link ? `${p.link.label}: ${p.link.url}` : '',
  ].filter(Boolean).join('\n')).join('\n\n');
  return {
    text: `${title}\n\n${text}`.trim(),
    html: `<!doctype html><html lang="en-GB"><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:600px;margin:0;padding:16px">
<h1 style="font-size:19px;margin:0 0 12px">${escapeHtml(title)}</h1>
${html}
</body></html>`,
  };
}
