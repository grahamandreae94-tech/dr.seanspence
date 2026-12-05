/*
 * forms.js — sends the site's Join forms (the hero form on index.html and the
 * full form on join.html) to your Google Form. Responses then appear in the
 * Google Form's Responses tab, and in a Google Sheet if you link one there.
 *
 * Until the Google Form settings below are filled in, entries go to the
 * site's own server instead (submit.php, server.py or server.js), which
 * saves them to volunteers.csv.
 */
(function () {
  // Fallback server endpoints (relative, so the site works in a sub-folder too).
  const API = {
    volunteer: 'api/volunteer',
    speaker: 'api/speaker'
  };

  /* ================= GOOGLE FORM CONNECTION =================
     Connected to the campaign's volunteer Google Form (Email, Name, Volunteer).
     To switch forms: open the form > ⋮ menu > "Get pre-filled link", fill in
     every question, click "Get link", and copy the formId (the code between
     /d/e/ and /viewform) and each entry.NNNN number into the settings below.
     Keep only Email and Name required in the Google Form, and leave sign-in
     off, or Google will silently reject the website's entries.
     Tip: Responses tab > "Link to Sheets" sends every entry to a Google Sheet.
  ============================================================ */
  const GOOGLE_FORMS = {
    volunteer: {
      formId: '1FAIpQLSc1T2qpOTGY6Aa8qkFfoEylEyeBCkIb83wEGB-ohQPZC2Xlfw',
      fields: {
        email:     'entry.576127676',    // Email (short answer, required)
        full_name: 'entry.420473009',    // Name (short answer, required)
        help:      'entry.548861675'     // Volunteer (checkboxes)
      },
      // Website checkbox label -> option label as spelled in the Google Form.
      // If you rename an option in the Google Form, update it here too.
      values: {
        help: {
          'Door knocking':    'Door Knock',
          'Yard signs':       'Yard Signs',
          'Precinct captain': 'Precinct Captain'
        }
      }
    }
  };

  const THANKS = {
    volunteer: 'Thank you for joining! Our team will be in touch soon.',
    speaker: 'Thank you! Your speaker request has been received.'
  };

  function collect(form) {
    const fd = new FormData(form);
    const data = {};
    for (const key of new Set(fd.keys())) {
      const values = fd.getAll(key).map(v => String(v));
      data[key] = key === 'help' ? values : values[0];
    }
    if (form.dataset.form === 'volunteer' && !data.help) data.help = [];
    return data;
  }

  function googleFormFor(type) {
    const cfg = GOOGLE_FORMS[type];
    return cfg && !cfg.formId.startsWith('PASTE_') ? cfg : null;
  }

  // Google Forms doesn't let other sites read its reply, so the request is
  // sent "no-cors": a network failure still throws, anything else is success.
  async function sendToGoogleForm(cfg, data) {
    const body = new URLSearchParams();
    for (const [name, entry] of Object.entries(cfg.fields)) {
      const map = (cfg.values && cfg.values[name]) || {};
      [].concat(data[name] ?? []).forEach(v => {
        const text = String(v).trim();
        if (text) body.append(entry, map[text] || text);
      });
    }
    await fetch('https://docs.google.com/forms/d/e/' + encodeURIComponent(cfg.formId) + '/formResponse',
      { method: 'POST', mode: 'no-cors', body });
  }

  async function sendToServer(type, data) {
    const res = await fetch(API[type], {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.ok) throw new Error(out.error || 'Something went wrong. Please try again.');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const type = form.dataset.form;
    const note = form.querySelector('.form-note');
    const btn = form.querySelector('button[type=submit]');
    const data = collect(form);

    btn.disabled = true;
    note.textContent = 'Sending…';
    try {
      if (!data.website) {                       // honeypot filled = bot: pretend it worked
        const gf = googleFormFor(type);
        if (gf) await sendToGoogleForm(gf, data);
        else await sendToServer(type, data);
      }
      note.textContent = THANKS[type];
      form.reset();
    } catch (err) {
      note.textContent = err instanceof TypeError
        ? 'Could not send your sign-up. Please check your connection and try again.'
        : err.message;
    } finally {
      btn.disabled = false;
    }
  }

  document.querySelectorAll('form[data-form]').forEach(f => f.addEventListener('submit', handleSubmit));
})();
