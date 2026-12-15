<?php
/**
 * GitHub webhook endpoint for automatic deployment of Tactical Island.
 *
 * Flow: GitHub "push" event -> signature check (HMAC SHA-256) -> branch check
 * -> write a trigger file. A systemd path unit (set up by
 * scripts/install-ubuntu.sh with TI_DEPLOY_HOOK=1) notices the file and runs
 * the deployment as root (git pull + build + restart). PHP itself never
 * executes commands and needs no sudo rights.
 *
 * Configuration lives outside the repository in an INI file
 * (default /etc/tactical-island/deploy.ini, override via SetEnv TI_DEPLOY_CONFIG):
 *   secret  = "<webhook secret>"
 *   branch  = "main"
 *   trigger = "/var/lib/tactical-island/trigger/request"
 */

declare(strict_types=1);

const MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;

function respond(int $status, string $message): void
{
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    echo $message, "\n";
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    respond(405, 'Method not allowed');
}

$configFile = getenv('TI_DEPLOY_CONFIG') ?: '/etc/tactical-island/deploy.ini';
$config = is_readable($configFile) ? parse_ini_file($configFile) : false;
if (!is_array($config) || empty($config['secret']) || empty($config['branch']) || empty($config['trigger'])) {
    respond(500, 'Deployment not configured');
}

$length = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
if ($length <= 0 || $length > MAX_PAYLOAD_BYTES) {
    respond(413, 'Invalid payload size');
}
$payload = (string)file_get_contents('php://input', false, null, 0, MAX_PAYLOAD_BYTES);

// GitHub signs the raw body with the shared secret.
$signature = (string)($_SERVER['HTTP_X_HUB_SIGNATURE_256'] ?? '');
$expected = 'sha256=' . hash_hmac('sha256', $payload, (string)$config['secret']);
if ($signature === '' || !hash_equals($expected, $signature)) {
    respond(403, 'Invalid signature');
}

$event = (string)($_SERVER['HTTP_X_GITHUB_EVENT'] ?? '');
if ($event === 'ping') {
    respond(200, 'pong');
}
if ($event !== 'push') {
    respond(202, 'Event ignored: ' . $event);
}

// Payload may be sent as JSON or as form field "payload".
$contentType = strtolower((string)($_SERVER['CONTENT_TYPE'] ?? ''));
if (str_starts_with($contentType, 'application/x-www-form-urlencoded')) {
    parse_str($payload, $form);
    $json = (string)($form['payload'] ?? '');
} else {
    $json = $payload;
}
$data = json_decode($json, true);
if (!is_array($data)) {
    respond(400, 'Invalid JSON');
}

$ref = (string)($data['ref'] ?? '');
if ($ref !== 'refs/heads/' . $config['branch']) {
    respond(202, 'Branch ignored: ' . $ref);
}
if (!empty($data['deleted'])) {
    respond(202, 'Branch deletion ignored');
}

$request = json_encode([
    'time'   => gmdate('c'),
    'commit' => preg_replace('/[^0-9a-f]/', '', (string)($data['after'] ?? '')),
    'pusher' => preg_replace('/[^\w.-]/', '', (string)($data['pusher']['name'] ?? '')),
]);
if (file_put_contents((string)$config['trigger'], $request . "\n", LOCK_EX) === false) {
    respond(500, 'Could not queue deployment');
}

respond(202, 'Deployment queued');
