#!/usr/bin/env python3
"""
Campaign site server: serves the website and appends form submissions
to volunteers.csv and speaker_requests.csv.

On your computer:  python3 server.py   (then open http://localhost:8000)
On cPanel:         "Setup Python App" loads passenger_wsgi.py, which
                   imports the WSGI `application` defined below.

Uses only the Python standard library — nothing to install.
"""
import csv
import json
import os
import re
import threading
from datetime import datetime, timezone
from wsgiref.simple_server import make_server, WSGIServer
from socketserver import ThreadingMixIn
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
PORT = int(os.environ.get("PORT", "8000"))

VOLUNTEER_CSV = BASE_DIR / "volunteers.csv"
SPEAKER_CSV = BASE_DIR / "speaker_requests.csv"

VOLUNTEER_COLUMNS = ["submitted_at", "full_name", "email", "door_knocking",
                     "yard_signs", "precinct_captain", "status", "assigned_to", "notes"]
SPEAKER_COLUMNS = ["submitted_at", "organization", "contact_email", "talk_type",
                   "details", "status", "event_date", "event_location", "notes"]

HELP_OPTIONS = {"Door knocking": "door_knocking",
                "Yard signs": "yard_signs",
                "Precinct captain": "precinct_captain"}
TALK_TYPES = {"Small business finance", "Church finance", "Other"}

# Only these files are served to the browser (never the CSVs).
# Matched on the last part of the URL, so the app also works when cPanel
# mounts it under a sub-folder (e.g. example.com/campaign/).
STATIC_FILES = {"": ("index.html", "text/html; charset=utf-8"),
                "index.html": ("index.html", "text/html; charset=utf-8"),
                "issues.html": ("issues.html", "text/html; charset=utf-8"),
                "join.html": ("join.html", "text/html; charset=utf-8"),
                "styles.css": ("styles.css", "text/css; charset=utf-8"),
                "site.js": ("site.js", "application/javascript; charset=utf-8"),
                "forms.js": ("forms.js", "application/javascript; charset=utf-8")}

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_BODY = 16 * 1024
write_lock = threading.Lock()


def clean(value, max_len=200):
    """Trim, cap length, and neutralise spreadsheet formula injection."""
    text = str(value or "").replace("\r", " ").strip()[:max_len]
    if text and text[0] in "=+-@\t":
        text = "'" + text
    return text


def append_row(path, columns, row):
    with write_lock:
        new_file = not path.exists() or path.stat().st_size == 0
        with path.open("a", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=columns)
            if new_file:
                writer.writeheader()
            writer.writerow({c: row.get(c, "") for c in columns})


def now():
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def handle_volunteer(data):
    name = clean(data.get("full_name"), 120)
    email = clean(data.get("email"), 160)
    if not name or not EMAIL_RE.match(email):
        raise ValueError("Please enter your name and a valid email.")
    chosen = data.get("help") or []
    if isinstance(chosen, str):
        chosen = [chosen]
    row = {"submitted_at": now(), "full_name": name, "email": email, "status": "New"}
    for label, col in HELP_OPTIONS.items():
        row[col] = "yes" if label in chosen else "no"
    append_row(VOLUNTEER_CSV, VOLUNTEER_COLUMNS, row)


def handle_speaker(data):
    org = clean(data.get("organization"), 160)
    email = clean(data.get("contact_email"), 160)
    talk = str(data.get("talk_type") or "").strip()
    if not org or not EMAIL_RE.match(email):
        raise ValueError("Please enter your organization and a valid email.")
    if talk not in TALK_TYPES:
        talk = "Other"
    append_row(SPEAKER_CSV, SPEAKER_COLUMNS, {
        "submitted_at": now(), "organization": org, "contact_email": email,
        "talk_type": talk, "details": clean(data.get("details"), 2000), "status": "New",
    })


ROUTES = {"volunteer": handle_volunteer, "speaker": handle_speaker}


def application(environ, start_response):
    """WSGI entry point (used by cPanel / Passenger and by local runs)."""
    method = environ.get("REQUEST_METHOD", "GET")
    path = (environ.get("SCRIPT_NAME", "") + environ.get("PATH_INFO", "")).rstrip("/")
    parts = path.split("/")

    def reply(status, body, ctype="application/json"):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
        start_response(status, [("Content-Type", ctype), ("Content-Length", str(len(body)))])
        return [body]

    # POST .../api/volunteer  or  .../api/speaker
    if method == "POST" and len(parts) >= 2 and parts[-2] == "api" and parts[-1] in ROUTES:
        try:
            length = int(environ.get("CONTENT_LENGTH") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY:
            return reply("413 Payload Too Large", {"ok": False, "error": "Request too large."})
        try:
            data = json.loads(environ["wsgi.input"].read(length))
            if not isinstance(data, dict):
                raise ValueError("Invalid request.")
            if data.get("website"):              # honeypot field filled = bot
                return reply("200 OK", {"ok": True})
            ROUTES[parts[-1]](data)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return reply("400 Bad Request", {"ok": False, "error": "Invalid request."})
        except ValueError as err:
            return reply("400 Bad Request", {"ok": False, "error": str(err) or "Invalid request."})
        return reply("200 OK", {"ok": True})

    if method in ("GET", "HEAD"):
        last = parts[-1] if parts else ""
        if last not in STATIC_FILES and "." not in last:
            last = ""                              # folder URL -> index.html
        entry = STATIC_FILES.get(last)
        if entry:
            return reply("200 OK", (BASE_DIR / entry[0]).read_bytes(), entry[1])

    return reply("404 Not Found", {"ok": False, "error": "Not found"})


class _ThreadingWSGIServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


if __name__ == "__main__":
    print(f"Serving on http://localhost:{PORT}  (Ctrl+C to stop)")
    make_server("0.0.0.0", PORT, application, server_class=_ThreadingWSGIServer).serve_forever()
