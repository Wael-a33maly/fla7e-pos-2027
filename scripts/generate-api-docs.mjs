import fs from 'node:fs';
import path from 'node:path';
import { buildOpenApiSpec } from '../serverP6';

const spec = buildOpenApiSpec();
const outDir = path.resolve('docs/api');
fs.mkdirSync(outDir, { recursive: true });

const postmanItems = Object.entries(spec.paths).flatMap(([routePath, methods]) =>
  Object.entries(methods).map(([method, meta]) => ({
    name: `${method.toUpperCase()} ${routePath} — ${(meta).summary || ''}`,
    request: {
      method: method.toUpperCase(),
      header: [
        { key: 'X-Tenant-ID', value: '{{tenantId}}' },
        { key: 'X-User-ID', value: '{{userId}}' },
        { key: 'X-Session-ID', value: '{{sessionId}}' },
        { key: 'Content-Type', value: 'application/json' },
      ],
      url: {
        raw: `{{baseUrl}}/api/v1${routePath}`,
        host: ['{{baseUrl}}'],
        path: ['api', 'v1', ...routePath.replace(/^\//, '').split('/')],
      },
    },
  }))
);

const collection = {
  info: {
    name: spec.info.title,
    description: spec.info.description,
    version: spec.info.version,
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'http://127.0.0.1:3000' },
    { key: 'tenantId', value: 'tenant_nakheel' },
    { key: 'userId', value: 'usr_super' },
    { key: 'sessionId', value: '' },
  ],
  item: postmanItems,
};

const outFile = path.join(outDir, 'postman_collection.json');
fs.writeFileSync(outFile, JSON.stringify(collection, null, 2));
console.log(`Generated ${outFile} with ${postmanItems.length} endpoints.`);
