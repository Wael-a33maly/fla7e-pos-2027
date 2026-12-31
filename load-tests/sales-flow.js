import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '15s', target: 10 },
    { duration: '30s', target: 25 },
    { duration: '15s', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
  },
};

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = __ENV.TENANT_ID || 'tenant_nakheel';
const USER_ID = __ENV.USER_ID || 'usr_nakheel_cashier1';
const SESSION_ID = __ENV.SESSION_ID || '';

export default function () {
  const headers = {
    'Content-Type': 'application/json',
    'X-Tenant-ID': TENANT_ID,
    'X-User-ID': USER_ID,
    'X-Session-ID': SESSION_ID,
  };
  const productsRes = http.get(`${BASE}/api/v1/products?per_page=20`, { headers });
  check(productsRes, { 'products 200': (r) => r.status === 200 });

  const pingRes = http.get(`${BASE}/api/v1/ping`);
  check(pingRes, { 'ping 204': (r) => r.status === 204 });

  sleep(0.5);
}
