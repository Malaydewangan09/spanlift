// Demo traffic: a steady 20 rps from a fixed pool of 2,000 identities, plus a price publish every
// PUBLISH_EVERY (3m) followed by a burst of 24 concurrent requests, which is what trips the naive cache.
import http from 'k6/http';
import { check } from 'k6';

const BASE = __ENV.PRICE_API_URL || 'http://price-api:8080';
const DURATION = __ENV.DURATION || '12m';
const IDENTITIES = 2000;
const SKUS = 400;
const BURST = Number(__ENV.BURST || 24);
// Lets a run warm the database and cache before the first publish, so minute one is not a cold-start spike.
const PUBLISH_START = __ENV.PUBLISH_START || '0s';
const PUBLISH_EVERY = __ENV.PUBLISH_EVERY || '3m';

export const options = {
  batchPerHost: BURST,
  scenarios: {
    steady: {
      executor: 'constant-arrival-rate',
      exec: 'steady',
      rate: 20,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 40,
      maxVUs: 200,
    },
    publish: {
      executor: 'constant-arrival-rate',
      exec: 'publishAndBurst',
      startTime: PUBLISH_START,
      rate: 1,
      timeUnit: PUBLISH_EVERY,
      duration: DURATION,
      preAllocatedVUs: 2,
      maxVUs: 4,
    },
  },
};

function identity() {
  return 'user-' + String(Math.floor(Math.random() * IDENTITIES)).padStart(4, '0');
}

function priceRequest() {
  const sku = 1 + Math.floor(Math.random() * SKUS);
  return ['GET', `${BASE}/prices/${sku}`, null, { headers: { 'X-User-Id': identity() }, timeout: '2s', tags: { name: 'price' } }];
}

export function steady() {
  const res = http.request(...priceRequest());
  check(res, { 'status is 200': (r) => r.status === 200 });
}

export function publishAndBurst() {
  check(http.post(`${BASE}/admin/prices/publish`, null, { tags: { name: 'publish' } }), { 'publish is 204': (r) => r.status === 204 });
  const responses = http.batch(Array.from({ length: BURST }, priceRequest));
  check(responses, { 'burst all 200': (rs) => rs.every((r) => r.status === 200) });
}
