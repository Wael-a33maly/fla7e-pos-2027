import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    sync_burst: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '10s', target: 10 },
        { duration: '20s', target: 20 },
        { duration: '10s', target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
  },
};

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = __ENV.TENANT_ID || 'tenant_nakheel';
const USER_ID = __ENV.USER_ID || 'usr_nakheel_mgr';
const SESSION_ID = __ENV.SESSION_ID || '';

export default function () {
  const headers = {
    'Content-Type': 'application/json',
    'X-Tenant-ID': TENANT_ID,
    'X-User-ID': USER_ID,
    'X-Session-ID': SESSION_ID,
  };
  const res = http.post(`${BASE}/api/v1/sync`, JSON.stringify({ items: [] }), { headers });
  check(res, { 'sync accepted or rate limited': (r) => r.status === 200 || r.status === 429 });
  sleep(1);
}
