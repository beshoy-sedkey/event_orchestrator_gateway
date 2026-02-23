/**
 * k6 Load Test – Resilient Event Orchestration Gateway
 *
 * Proves: 100 concurrent virtual users, zero HTTP failures, p95 < 150ms.
 *
 * Run locally:
 *   k6 run k6/load-test.js
 *
 * Run via Docker Compose:
 *   docker compose --profile load-test run --rm k6
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { hmac } from 'k6/crypto'; // built-in, synchronous — no async needed

// ── Custom metrics ────────────────────────────────────────────────────────────
const successRate   = new Rate('event_success_rate');
const sloBreaches   = new Counter('slo_breaches_150ms');
const ingestLatency = new Trend('ingest_latency_ms', true);

// ── Test configuration ────────────────────────────────────────────────────────
export const options = {
  scenarios: {
    // Scenario 1: Sustained burst – 100 concurrent VUs for 30 seconds
    flash_sale_burst: {
      executor: 'constant-vus',
      vus: 100,
      duration: '30s',
    },
    // Scenario 2: Ramp-up to validate graceful scaling
    ramp_up: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 50 },
        { duration: '20s', target: 100 },
        { duration: '10s', target: 0 },
      ],
      startTime: '35s',
    },
  },
  thresholds: {
    'ingest_latency_ms':  ['p(95)<150'],
    'http_req_failed':    ['rate==0'],
    'event_success_rate': ['rate==1.0'],
  },
};

// ── Constants ─────────────────────────────────────────────────────────────────
const GATEWAY_URL = __ENV.GATEWAY_URL || 'http://localhost:3000';
const HMAC_SECRET = __ENV.HMAC_SECRET || 'super-secret-key-change-in-production';

const EVENT_TYPES = [
  'ORDER_CREATED',
  'ORDER_UPDATED',
  'SHIPMENT_DISPATCHED',
  'SHIPMENT_DELIVERED',
  'SHIPMENT_FAILED',
  'COURIER_OUTAGE',
];

const SEED_ORDER_IDS = Array.from(
  { length: 20 },
  (_, i) => `ORD-SEED-${String(i + 1).padStart(4, '0')}`,
);

// ── Helpers ───────────────────────────────────────────────────────────────────
function buildPayload() {
  const orderId = SEED_ORDER_IDS[Math.floor(Math.random() * SEED_ORDER_IDS.length)];
  return {
    event_id:   `evt-${__VU}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    event_type: EVENT_TYPES[Math.floor(Math.random() * EVENT_TYPES.length)],
    order_id:   orderId,
    source:     'k6-load-test',
    payload: {
      amount:   parseFloat((Math.random() * 500 + 10).toFixed(2)),
      currency: 'USD',
      vu:       __VU,
      iter:     __ITER,
    },
  };
}

// ── Main VU function (synchronous — no async/await needed) ───────────────────
export default function () {
  const body      = JSON.stringify(buildPayload());
  // k6/crypto.hmac() is synchronous, reliable at any concurrency level
  const signature = 'sha256=' + hmac('sha256', HMAC_SECRET, body, 'hex');

  const res = http.post(`${GATEWAY_URL}/events/ingest`, body, {
    headers: {
      'Content-Type': 'application/json',
      'X-Signature':  signature,
    },
    timeout: '5s',
  });

  const duration = res.timings.duration;

  ingestLatency.add(duration);
  successRate.add(res.status === 202);
  if (duration > 150) sloBreaches.add(1);

  check(res, {
    'HTTP 202 Accepted': (r) => r.status === 202,
    'Response < 150ms':  (r) => r.timings.duration < 150,
    'Has job_id':        (r) => {
      try { return JSON.parse(r.body).data?.job_id != null; }
      catch { return false; }
    },
  });

  sleep(0.05);
}

// ── End-of-test summary ───────────────────────────────────────────────────────
export function handleSummary(data) {
  const passed = data.metrics['http_req_failed']?.values?.rate === 0;
  const p95    = data.metrics['ingest_latency_ms']?.values?.['p(95)'];
  const total  = data.metrics['http_reqs']?.values?.count;

  console.log('');
  console.log('═══════════════════════════════════════════════');
  console.log('  EVENT GATEWAY LOAD TEST RESULTS');
  console.log('═══════════════════════════════════════════════');
  console.log(`  Total requests   : ${total}`);
  console.log(`  HTTP error rate  : ${(data.metrics['http_req_failed']?.values?.rate * 100).toFixed(2)}%`);
  console.log(`  p95 latency      : ${p95?.toFixed(2)}ms  (SLO: < 150ms)`);
  console.log(`  Success rate     : ${(data.metrics['event_success_rate']?.values?.rate * 100).toFixed(2)}%`);
  console.log(`  SLO breaches     : ${data.metrics['slo_breaches_150ms']?.values?.count ?? 0}`);
  console.log(`  Overall          : ${passed ? 'PASS ✓' : 'FAIL ✗'}`);
  console.log('═══════════════════════════════════════════════');

  // 'results.json' — relative to /scripts inside the container
  return { 'results.json': JSON.stringify(data, null, 2) };
}
