#!/usr/bin/env node
/*
 * Campaign site server (Node.js version of server.py — use one or the other).
 * Serves the website and appends form submissions to
 * volunteers.csv and speaker_requests.csv.
 *
 * On your computer:  node server.js   (then open http://localhost:8000)
 * On cPanel:         "Setup Node.js App" with Application startup file = server.js.
 *                    Passenger assigns the port automatically.
 *
 * Uses only Node's built-in modules — nothing to install. Node 18+.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE_DIR = __dirname;
const PORT = Number(process.env.PORT || 8000);

const VOLUNTEER_CSV = path.join(BASE_DIR, 'volunteers.csv');
const SPEAKER_CSV = path.join(BASE_DIR, 'speaker_requests.csv');

const VOLUNTEER_COLUMNS = ['submitted_at', 'full_name', 'email', 'door_knocking',
  'yard_signs', 'precinct_captain', 'status', 'assigned_to', 'notes'];
const SPEAKER_COLUMNS = ['submitted_at', 'organization', 'contact_email', 'talk_type',
  'details', 'status', 'event_date', 'event_location', 'notes'];

const HELP_OPTIONS = { 'Door knocking': 'door_knocking', 'Yard signs': 'yard_signs',
  'Precinct captain': 'precinct_captain' };
const TALK_TYPES = new Set(['Small business finance', 'Church finance', 'Other']);

// Only these files are served to the browser (never the CSVs).
// Matched on the last part of the URL, so the app also works when cPanel
// mounts it under a sub-folder (e.g. example.com/campaign/).
const STATIC_FILES = {
  '': ['index.html', 'text/html; charset=utf-8'],
  'index.html': ['index.html', 'text/html; charset=utf-8'],
  'issues.html': ['issues.html', 'text/html; charset=utf-8'],
  'join.html': ['join.html', 'text/html; charset=utf-8'],
  'styles.css': ['styles.css', 'text/css; charset=utf-8'],
  'site.js': ['site.js', 'application/javascript; charset=utf-8'],
  'forms.js': ['forms.js', 'application/javascript; charset=utf-8'],
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MAX_BODY = 16 * 1024;

/** Trim, cap length, and neutralise spreadsheet formula injection. */
function clean(value, maxLen = 200) {
  let text = String(value ?? '').replace(/\r/g, ' ').trim().slice(0, maxLen);
  if (text && '=+-@\t'.includes(text[0])) text = "'" + text;
  return text;
}

function csvCell(value) {
  const s = String(value ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// Serialise writes so simultaneous submissions never interleave.
let queue = Promise.resolve();
function appendRow(file, columns, row) {
  queue = queue.then(async () => {
    let needsHeader = true;
    try { needsHeader = (await fs.promises.stat(file)).size === 0; } catch {}
    const lines = [];
    if (needsHeader) lines.push(columns.join(','));
    lines.push(columns.map(c => csvCell(row[c])).join(','));
    await fs.promises.appendFile(file, lines.join('\r\n') + '\r\n', 'utf8');
  });
  return queue;
}

function now() {
  const d = new Date();
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const pad = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

async function handleVolunteer(data) {
  const name = clean(data.full_name, 120);
  const email = clean(data.email, 160);
  if (!name || !EMAIL_RE.test(email)) throw new Error('Please enter your name and a valid email.');
  const chosen = [].concat(data.help || []);
  const row = { submitted_at: now(), full_name: name, email, status: 'New' };
  for (const [label, col] of Object.entries(HELP_OPTIONS)) row[col] = chosen.includes(label) ? 'yes' : 'no';
  await appendRow(VOLUNTEER_CSV, VOLUNTEER_COLUMNS, row);
}

async function handleSpeaker(data) {
  const org = clean(data.organization, 160);
  const email = clean(data.contact_email, 160);
  if (!org || !EMAIL_RE.test(email)) throw new Error('Please enter your organization and a valid email.');
  const talk = TALK_TYPES.has(String(data.talk_type || '').trim()) ? String(data.talk_type).trim() : 'Other';
  await appendRow(SPEAKER_CSV, SPEAKER_COLUMNS, {
    submitted_at: now(), organization: org, contact_email: email,
    talk_type: talk, details: clean(data.details, 2000), status: 'New',
  });
}

const ROUTES = { volunteer: handleVolunteer, speaker: handleSpeaker };

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const parts = req.url.split('?')[0].replace(/\/+$/, '').split('/');
  let last = parts[parts.length - 1] || '';

  if (req.method === 'GET' || req.method === 'HEAD') {
    if (!(last in STATIC_FILES) && !last.includes('.')) last = ''; // folder URL -> index.html
    const entry = STATIC_FILES[last];
    if (!entry) return sendJson(res, 404, { ok: false, error: 'Not found' });
    return fs.readFile(path.join(BASE_DIR, entry[0]), (err, content) => {
      if (err) return sendJson(res, 500, { ok: false, error: 'Could not read file.' });
      res.writeHead(200, { 'Content-Type': entry[1] });
      res.end(content);
    });
  }

  const isApi = parts.length >= 2 && parts[parts.length - 2] === 'api';
  const handler = req.method === 'POST' && isApi && Object.hasOwn(ROUTES, last) && ROUTES[last];
  if (!handler) return sendJson(res, 404, { ok: false, error: 'Not found' });

  let size = 0;
  const chunks = [];
  req.on('data', chunk => {
    size += chunk.length;
    if (size > MAX_BODY) { sendJson(res, 413, { ok: false, error: 'Request too large.' }); req.destroy(); }
    else chunks.push(chunk);
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    try {
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid request.');
      if (data.website) return sendJson(res, 200, { ok: true }); // honeypot filled = bot
      await handler(data);
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof SyntaxError ? 'Invalid request.' : err.message });
    }
  });
});

// Under cPanel/Passenger the port passed here is replaced automatically.
server.listen(PORT, () => console.log(`Serving on http://localhost:${PORT}  (Ctrl+C to stop)`));

module.exports = server;
