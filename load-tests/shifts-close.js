import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 10,
  duration: '20s',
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
    'X-Tenant-ID': TENANT_ID,
    'X-User-ID': USER_ID,
    'X-Session-ID': SESSION_ID,
  };
  const dash = http.get(`${BASE}/api/v1/bootstrap/public`, { headers });
  check(dash, { 'bootstrap/public 200': (r) => r.status === 200 });
  const health = http.get(`${BASE}/api/v1/health`);
  check(health, { 'health 200': (r) => r.status === 200 });
  sleep(0.5);
}
