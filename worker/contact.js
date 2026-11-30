// POST /api/contact – prüft Turnstile, validiert das Formular und versendet die Anfrage über Brevo.
//
// Benötigte Umgebungsvariablen (Cloudflare → Workers & Pages → Worker → Settings → Variables and Secrets):
//   BREVO_API_KEY     (Secret)  API-Schlüssel aus Brevo → SMTP & API → API Keys
//   TURNSTILE_SECRET  (Secret)  Secret Key des Turnstile-Widgets
// Optional:
//   MAIL_FROM         Absender, Standard: kontakt@ns-buchhaltungsservice.de (Domain muss in Brevo verifiziert sein)

// Empfänger ist fest im Code – das Formular kann an niemanden sonst senden.
const MAIL_TO = 'info@ns-buchhaltungsservice.de'; // TODO: echtes Postfach von Tanja eintragen
const DEFAULT_FROM = 'kontakt@ns-buchhaltungsservice.de';

const TOPICS = [
  'Laufende Buchhaltung',
  'Lohnabrechnung',
  'Buchhaltung und Lohnabrechnung',
  'Büroservice',
  'Etwas anderes',
];

const LIMITS = { name: 100, company: 150, phone: 40, email: 200, msg: 5000 };
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

// Zeilenumbrüche und Steuerzeichen aus einzeiligen Feldern entfernen
const oneLine = v => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
const multiLine = v => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim();

export async function handleContact(request, env) {
  if (request.method !== 'POST') return json(405, { ok: false, error: 'method_not_allowed' });

  // Ohne Konfiguration wird nichts versendet (fail closed)
  if (!env.BREVO_API_KEY || !env.TURNSTILE_SECRET) {
    return json(503, { ok: false, error: 'not_configured' });
  }

  const type = request.headers.get('content-type') || '';
  if (!type.includes('multipart/form-data') && !type.includes('application/x-www-form-urlencoded')) {
    return json(415, { ok: false, error: 'bad_request' });
  }
  if (Number(request.headers.get('content-length') || 0) > 20000) {
    return json(413, { ok: false, error: 'too_large' });
  }

  let form;
  try { form = await request.formData(); } catch { return json(400, { ok: false, error: 'bad_request' }); }

  // Honeypot: von Menschen unsichtbar, Bots füllen es aus
  if (oneLine(form.get('website'))) return json(200, { ok: true });

  const name = oneLine(form.get('name'));
  const company = oneLine(form.get('company'));
  const phone = oneLine(form.get('phone'));
  const email = oneLine(form.get('email'));
  const topicRaw = oneLine(form.get('topic'));
  const topic = TOPICS.includes(topicRaw) ? topicRaw : 'Nicht angegeben';
  const msg = multiLine(form.get('msg'));
  const consent = form.get('consent') === 'yes';

  if (!name || !email || !EMAIL_RE.test(email) || !consent ||
      name.length > LIMITS.name || company.length > LIMITS.company || phone.length > LIMITS.phone ||
      email.length > LIMITS.email || msg.length > LIMITS.msg) {
    return json(422, { ok: false, error: 'invalid' });
  }

  // Turnstile serverseitig prüfen
  const token = oneLine(form.get('cf-turnstile-response'));
  if (!token) return json(403, { ok: false, error: 'captcha' });
  const verify = new FormData();
  verify.append('secret', String(env.TURNSTILE_SECRET).trim());
  verify.append('response', token);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) verify.append('remoteip', ip);
  let captcha;
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: verify });
    captcha = await r.json();
  } catch {
    return json(502, { ok: false, error: 'captcha_unavailable' });
  }
  if (!captcha.success) return json(403, { ok: false, error: 'captcha' });

  const text = [
    'Neue Anfrage über ns-buchhaltungsservice.de',
    '',
    `Name:     ${name}`,
    `Firma:    ${company || '–'}`,
    `E-Mail:   ${email}`,
    `Telefon:  ${phone || '–'}`,
    `Thema:    ${topic}`,
    '',
    'Nachricht:',
    msg || '–',
    '',
    '—',
    'Einwilligung zur Datenverarbeitung erteilt.',
  ].join('\n');

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': String(env.BREVO_API_KEY).trim(), 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: 'Website NS Buchhaltungsservice', email: env.MAIL_FROM || DEFAULT_FROM },
      to: [{ email: MAIL_TO, name: 'Tanja Lubimenko' }],
      replyTo: { email, name },
      subject: `Anfrage Website: ${company || name} (${topic})`,
      textContent: text,
    }),
  });

  if (!res.ok) {
    console.error('Brevo error', res.status, await res.text().catch(() => ''));
    return json(502, { ok: false, error: 'send_failed' });
  }
  return json(200, { ok: true });
}
