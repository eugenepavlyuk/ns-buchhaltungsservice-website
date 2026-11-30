(function(){
  const $ = id => document.getElementById(id);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Kopfzeile bekommt beim Scrollen einen Hintergrund
  const top = document.getElementById('top');
  if (top) {
    const onScroll = () => top.classList.toggle('scrolled', window.scrollY > 24);
    window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  }

  // Elemente beim Scrollen sanft einblenden
  const items = document.querySelectorAll('.reveal');
  if (!reduce && 'IntersectionObserver' in window && items.length) {
    document.documentElement.classList.add('js');
    const io = new IntersectionObserver(entries => entries.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach(el => io.observe(el));
  }

  // Fristenkalender
  const key = d => d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  function easter(y){ // Gauß / Anonymous Gregorian
    const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mon = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, mon - 1, day);
  }
  const cache = {};
  function holidays(y){
    if (cache[y]) return cache[y];
    const e = easter(y), fixed = (m, d) => new Date(y, m - 1, d);
    // Keine Bankarbeitstage (bundesweit, inkl. 24.12. und 31.12.)
    const bank = [fixed(1,1), addDays(e,-2), addDays(e,1), fixed(5,1), fixed(12,24), fixed(12,25), fixed(12,26), fixed(12,31)];
    // Gesetzliche Feiertage in Bayern (für die Lohnsteuer-Frist, § 108 Abs. 3 AO)
    const by = [fixed(1,1), fixed(1,6), addDays(e,-2), addDays(e,1), fixed(5,1), addDays(e,39), addDays(e,50), addDays(e,60),
                fixed(8,15), fixed(10,3), fixed(11,1), fixed(12,25), fixed(12,26)];
    return cache[y] = { bank: new Set(bank.map(key)), by: new Set(by.map(key)) };
  }
  const weekend = d => d.getDay() === 0 || d.getDay() === 6;
  const isBankDay = d => !weekend(d) && !holidays(d.getFullYear()).bank.has(key(d));
  const isWorkDayBY = d => !weekend(d) && !holidays(d.getFullYear()).by.has(key(d));
  function nthLastBankDay(y, m, n){
    let d = new Date(y, m + 1, 0), count = 0;
    for (;;) { if (isBankDay(d) && ++count === n) return d; d = addDays(d, -1); }
  }
  function lstDue(y, m){
    let d = new Date(y, m, 10);
    while (!isWorkDayBY(d)) d = addDays(d, 1);
    return d;
  }
  const WD = ['So','Mo','Di','Mi','Do','Fr','Sa'];
  const show = (el, d) => { el.innerHTML = '<b>' + d.getDate() + '.</b>' + WD[d.getDay()] + ' · ' + d.toLocaleDateString('de-DE', { month: 'short' }).replace('.', ''); };

  const monthOut = $('month');
  if (monthOut) {
    const now = new Date();
    let cur = new Date(now.getFullYear(), now.getMonth(), 1);
    function render(){
      const y = cur.getFullYear(), m = cur.getMonth();
      monthOut.textContent = cur.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
      show($('dNachweis'), nthLastBankDay(y, m, 5));
      show($('dSV'), nthLastBankDay(y, m, 3));
      show($('dLSt'), lstDue(y, m));
    }
    $('prevM').addEventListener('click', () => { cur = new Date(cur.getFullYear(), cur.getMonth() - 1, 1); render(); });
    $('nextM').addEventListener('click', () => { cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1); render(); });
    render();
  }

  // Kontakt: Versand über /api/contact (Cloudflare Worker + Brevo)
  const cf = $('contactForm');
  // Turnstile erst laden, wenn jemand das Formular benutzt (keine Verbindung zu Cloudflare-Challenges beim reinen Seitenaufruf)
  let tsLoaded = false;
  const loadTurnstile = () => {
    if (tsLoaded) return; tsLoaded = true;
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'; s.async = true; s.defer = true;
    document.head.appendChild(s);
  };
  cf.addEventListener('focusin', loadTurnstile, { once: true });
  cf.addEventListener('pointerdown', loadTurnstile, { once: true });

  const errors = {
    invalid: 'Bitte prüfen Sie Name, E-Mail-Adresse und die Einwilligung.',
    captcha: 'Die Sicherheitsprüfung ist fehlgeschlagen. Bitte warten Sie einen Moment und versuchen Sie es erneut.',
    default: 'Die Anfrage konnte leider nicht gesendet werden. Bitte schreiben Sie mir direkt per E-Mail oder rufen Sie an.',
  };
  cf.addEventListener('submit', async e => {
    e.preventDefault();
    const ok = $('formOk'), err = $('formErr'), btn = cf.querySelector('button[type=submit]');
    ok.hidden = true; err.hidden = true;
    if (!cf.reportValidity()) return;
    const data = new FormData(cf);
    if (!data.get('cf-turnstile-response')) { loadTurnstile(); err.textContent = errors.captcha; err.hidden = false; return; }
    btn.disabled = true;
    try {
      const r = await fetch('/api/contact', { method: 'POST', body: data });
      const res = await r.json().catch(() => ({}));
      if (r.ok && res.ok) { cf.reset(); ok.hidden = false; }
      else { err.textContent = errors[res.error] || errors.default; err.hidden = false; }
    } catch (_) {
      err.textContent = errors.default; err.hidden = false;
    } finally {
      btn.disabled = false;
      try { window.turnstile && window.turnstile.reset(); } catch (_) {}
    }
  });

  // Kopieren
  document.querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', () => {
    const el = $(b.dataset.copy), txt = el.textContent;
    const done = () => { b.textContent = 'Kopiert'; setTimeout(() => b.textContent = 'Kopieren', 1600); };
    try {
      navigator.clipboard.writeText(txt).then(done, () => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
    } catch (_) {}
  }));

  // Checkliste merken (nur in diesem Browser)
  document.querySelectorAll('.check input').forEach(cb => {
    try { cb.checked = localStorage.getItem('nsb-' + cb.id) === '1'; } catch (_) {}
    cb.addEventListener('change', () => { try { localStorage.setItem('nsb-' + cb.id, cb.checked ? '1' : '0'); } catch (_) {} });
  });
})();
