import fs from 'node:fs';
import path from 'node:path';

const storePath = path.resolve('data/mizan-store.json');
const days = Math.max(1, Number(process.argv[2] || 30));

if (!fs.existsSync(storePath)) {
  console.log('No local store file found at data/mizan-store.json.');
  process.exit(0);
}

const raw = JSON.parse(fs.readFileSync(storePath, 'utf-8'));
const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
let removedIdem = 0;

if (raw.processedIdempotencyKeys && typeof raw.processedIdempotencyKeys === 'object') {
  for (const key of Object.keys(raw.processedIdempotencyKeys)) {
    const ts = Date.parse(raw.processedIdempotencyKeys[key]?.createdAt || '');
    if (Number.isFinite(ts) && ts < cutoffMs) {
      delete raw.processedIdempotencyKeys[key];
      removedIdem += 1;
    }
  }
}

let removedDead = 0;
if (Array.isArray(raw.p6WebhookDeadLetters)) {
  const before = raw.p6WebhookDeadLetters.length;
  raw.p6WebhookDeadLetters = raw.p6WebhookDeadLetters.filter((d) => {
    const ts = Date.parse(d?.movedAt || '');
    return !Number.isFinite(ts) || ts >= cutoffMs;
  });
  removedDead = before - raw.p6WebhookDeadLetters.length;
}

if (removedIdem > 0 || removedDead > 0) {
  fs.writeFileSync(storePath, JSON.stringify(raw, null, 2), 'utf-8');
}
console.log(`Pruned ${removedIdem} idempotency keys and ${removedDead} dead letters older than ${days} days.`);
