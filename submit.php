<?php
/*
 * submit.php — PHP version of the form handler, for standard cPanel hosting
 * (no Python or Node app needed). Appends each submission to
 * volunteers.csv / speaker_requests.csv.
 *
 * Upload index.html, forms.js, submit.php and .htaccess to public_html
 * (or a sub-folder). The .htaccess file routes api/volunteer and
 * api/speaker here.
 *
 * CSV location: by default the files are kept in a "campaign-data" folder
 * NEXT TO public_html (not inside it), so nobody can download them from the
 * web. It is created automatically. Download the CSVs with cPanel File Manager.
 */

declare(strict_types=1);

date_default_timezone_set('America/New_York');   // Prince William County time

// Folder outside the public web root: /home/USER/campaign-data
$DATA_DIR = dirname(__DIR__) . '/campaign-data';

// If public_html's parent isn't writable, fall back to a protected sub-folder.
if (!is_dir($DATA_DIR) && !@mkdir($DATA_DIR, 0750, true)) {
    $DATA_DIR = __DIR__ . '/campaign-data';
    if (!is_dir($DATA_DIR)) {
        @mkdir($DATA_DIR, 0750, true);
    }
    if (!file_exists($DATA_DIR . '/.htaccess')) {
        @file_put_contents($DATA_DIR . '/.htaccess', "Require all denied\n");
    }
}

const VOLUNTEER_COLUMNS = ['submitted_at', 'full_name', 'email', 'door_knocking',
    'yard_signs', 'precinct_captain', 'status', 'assigned_to', 'notes'];
const SPEAKER_COLUMNS = ['submitted_at', 'organization', 'contact_email', 'talk_type',
    'details', 'status', 'event_date', 'event_location', 'notes'];
const HELP_OPTIONS = ['Door knocking' => 'door_knocking', 'Yard signs' => 'yard_signs',
    'Precinct captain' => 'precinct_captain'];
const TALK_TYPES = ['Small business finance', 'Church finance', 'Other'];
const MAX_BODY = 16384;

header('Content-Type: application/json');
header('X-Content-Type-Options: nosniff');

function respond(int $status, array $payload): void
{
    http_response_code($status);
    echo json_encode($payload);
    exit;
}

/** Trim, cap length, and neutralise spreadsheet formula injection. */
function clean($value, int $maxLen = 200): string
{
    $text = is_scalar($value) ? (string)$value : '';
    $text = trim(str_replace("\r", ' ', $text));
    $text = mb_substr($text, 0, $maxLen);
    if ($text !== '' && strpos("=+-@\t", $text[0]) !== false) {
        $text = "'" . $text;
    }
    return $text;
}

function validEmail(string $email): bool
{
    return (bool)preg_match('/^[^@\s]+@[^@\s]+\.[^@\s]+$/', $email);
}

function appendRow(string $file, array $columns, array $row): void
{
    $fh = fopen($file, 'c+');
    if ($fh === false) {
        respond(500, ['ok' => false, 'error' => 'Could not save your submission. Please try again later.']);
    }
    flock($fh, LOCK_EX);                       // one writer at a time
    fseek($fh, 0, SEEK_END);
    if (ftell($fh) === 0) {
        fputcsv($fh, $columns, ',', '"', '');
    }
    $line = [];
    foreach ($columns as $c) {
        $line[] = $row[$c] ?? '';
    }
    fputcsv($fh, $line, ',', '"', '');
    fflush($fh);
    flock($fh, LOCK_UN);
    fclose($fh);
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    respond(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

$form = $_GET['form'] ?? '';
if (!in_array($form, ['volunteer', 'speaker'], true)) {
    respond(404, ['ok' => false, 'error' => 'Not found']);
}

$raw = file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
if ($raw === false || $raw === '' || strlen($raw) > MAX_BODY) {
    respond(413, ['ok' => false, 'error' => 'Request too large.']);
}
$data = json_decode($raw, true);
if (!is_array($data) || array_is_list($data) && $data !== []) {
    respond(400, ['ok' => false, 'error' => 'Invalid request.']);
}
if (!empty($data['website'])) {               // honeypot field filled = bot
    respond(200, ['ok' => true]);
}

$now = date('c');

if ($form === 'volunteer') {
    $name = clean($data['full_name'] ?? '', 120);
    $email = clean($data['email'] ?? '', 160);
    if ($name === '' || !validEmail($email)) {
        respond(400, ['ok' => false, 'error' => 'Please enter your name and a valid email.']);
    }
    $chosen = $data['help'] ?? [];
    if (!is_array($chosen)) {
        $chosen = [$chosen];
    }
    $row = ['submitted_at' => $now, 'full_name' => $name, 'email' => $email, 'status' => 'New'];
    foreach (HELP_OPTIONS as $label => $col) {
        $row[$col] = in_array($label, $chosen, true) ? 'yes' : 'no';
    }
    appendRow($DATA_DIR . '/volunteers.csv', VOLUNTEER_COLUMNS, $row);
} else {
    $org = clean($data['organization'] ?? '', 160);
    $email = clean($data['contact_email'] ?? '', 160);
    if ($org === '' || !validEmail($email)) {
        respond(400, ['ok' => false, 'error' => 'Please enter your organization and a valid email.']);
    }
    $talk = is_string($data['talk_type'] ?? null) ? trim($data['talk_type']) : '';
    if (!in_array($talk, TALK_TYPES, true)) {
        $talk = 'Other';
    }
    appendRow($DATA_DIR . '/speaker_requests.csv', SPEAKER_COLUMNS, [
        'submitted_at' => $now, 'organization' => $org, 'contact_email' => $email,
        'talk_type' => $talk, 'details' => clean($data['details'] ?? '', 2000), 'status' => 'New',
    ]);
}

respond(200, ['ok' => true]);
