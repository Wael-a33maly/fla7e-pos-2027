import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 20,
  duration: '30s',
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
  },
};

const BASE = __ENV.BASE_URL || 'http://127.0.0.1:3000';
const TENANT_ID = __ENV.TENANT_ID || 'tenant_nakheel';
const USER_ID = __ENV.USER_ID || 'usr_nakheel_cashier1';
const SESSION_ID = __ENV.SESSION_ID || '';
const TERMS = ['', 'عصير', 'قهوة', 'مياه', 'حليب'];

export default function () {
  const q = encodeURIComponent(TERMS[__ITER % TERMS.length]);
  const res = http.get(`${BASE}/api/v1/products?q=${q}&per_page=20`, {
    headers: {
      'X-Tenant-ID': TENANT_ID,
      'X-User-ID': USER_ID,
      'X-Session-ID': SESSION_ID,
    },
  });
  check(res, { 'search 200': (r) => r.status === 200 });
  sleep(0.3);
}
