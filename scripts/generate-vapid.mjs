import { generateVapidKeyPair } from '../serverP6.ts';

const pair = generateVapidKeyPair();
console.log('=== A33maly VAPID Key Pair (EC P-256) ===');
console.log('WARNING: Rotating VAPID keys invalidates all existing browser Push subscriptions.');
console.log(`VAPID_PUBLIC_KEY=${pair.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${pair.privateKey}`);
