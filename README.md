# Resilient Event Orchestration Gateway

A production-grade, asynchronous event ingestion and processing system designed to absorb massive traffic bursts (flash sales, courier outages) without blocking, losing data, or degrading performance.

---

## Stack

| Layer | Technology | Why |
|---|---|---|
| Runtime | Node.js 20 | Non-blocking I/O native |
| Framework | NestJS + TypeScript | Modular clean architecture |
| Queue | BullMQ (Redis-backed) | Built-in retry, backoff, DLQ |
| Persistence | MongoDB + Mongoose | Flexible document model for event logs |
| Idempotency store | Redis | Atomic SET NX for exactly-once guarantee |
| Load test | k6 | Scriptable, metrics-native |

---

## Quick Start

```bash
# 1. Copy environment config
cp .env.example .env

# 2. Spin up everything (app + redis + mongo)
docker compose up --build

# 3. In a second terminal – run load test (100 concurrent VUs)
docker compose --profile load-test run --rm k6
```

> The app is ready when you see: `Event Gateway listening on port 3000`

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                     CLIENT / FLASH SALE                         │
└───────────────────────────┬─────────────────────────────────────┘
                            │ POST /events/ingest
                            │ X-Signature: sha256=<hmac>
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  INGESTION LAYER (thin, target < 150ms)                         │
│                                                                 │
│  1. HmacGuard  → HMAC-SHA256 signature validation               │
│  2. ValidationPipe → DTO shape + enum validation                │
│  3. EventsService.enqueue() → BullMQ ADD (jobId = event_id)     │
│  4. Return 202 Accepted                                         │
└───────────────────────────┬─────────────────────────────────────┘
                            │
                    Redis Queue (BullMQ)
                            │
                            ▼
┌─────────────────────────────────────────────────────────────────┐
│  WORKER (EventProcessor, concurrency=10)                        │
│                                                                 │
│  1. Idempotency check → Redis SET NX (skip if duplicate)        │
│  2. Contextual lookup → MongoDB (fetch order state)             │
│  3. Routing Service   → simulated 2s, 20% transient failure     │
│  4. Persist result    → MongoDB $push to event_log              │
│                                                                 │
│  On failure: BullMQ exponential backoff (1s→2s→4s→8s→16s)      │
│  After 5 failures: job → Failed Queue (DLQ)                     │
└─────────────────────────────────────────────────────────────────┘
```

---

## Endpoint

### `POST /events/ingest`

**Headers:**

| Header | Required | Description |
|---|---|---|
| `Content-Type` | Yes | `application/json` |
| `X-Signature` | Yes | `sha256=<HMAC-SHA256 hex of raw body>` |

**Body:**

```json
{
  "event_id":   "evt_unique_123",
  "event_type": "SHIPMENT_DISPATCHED",
  "order_id":   "ORD-0042",
  "payload":    { "amount": 99.99, "currency": "USD" },
  "source":     "checkout-service"
}
```

**Response `202 Accepted`:**

```json
{
  "status": "accepted",
  "message": "Event queued for processing",
  "data": {
    "queued":    true,
    "job_id":    "evt_unique_123",
    "event_id":  "evt_unique_123"
  }
}
```

---

## Dead Letter Queue (DLQ) Strategy

### How DLQs work in this system

BullMQ's "Failed" queue is our DLQ. When a job exhausts all retry attempts (default: 5), it is moved from the active queue into the **failed queue** with its full history: original payload, all error messages, timestamps, and attempt count.

**Configuration:**
```typescript
// events.service.ts
await this.queue.add('process-event', dto, {
  jobId: dto.event_id,
  attempts: 5,
  backoff: { type: 'exponential', delay: 1000 },
  removeOnFail: false, // ← NEVER purge failed jobs; they ARE the DLQ
});
```

### Backoff Schedule

| Attempt | Delay before retry |
|---|---|
| 1 | Immediate |
| 2 | 1 second |
| 3 | 2 seconds |
| 4 | 4 seconds |
| 5 | 8 seconds |
| → DLQ | After attempt 5 fails |

### Inspecting the DLQ

```bash
# Connect to Redis
docker exec -it event-redis redis-cli

# List all failed job IDs
LRANGE bull:event-processing:failed 0 -1

# Inspect a specific failed job
HGETALL bull:event-processing:1234
```

### DLQ Remediation Workflow

1. **Alert**: A `MOVED TO DLQ` log line is emitted (visible in application logs)
2. **Inspect**: Read the job payload and error trace from Redis or Bull Board UI
3. **Fix**: If the root cause is infrastructure (e.g., Routing Service was down), simply retry:
   ```bash
   # Bull Board UI → click "Retry" on failed job
   # Or via BullMQ API:
   const job = await queue.getJob(jobId);
   await job.retry();
   ```
4. **Prevent**: For permanent failures (bad payload schema), fix the producer and archive the job.

### Monitoring (Optional: Bull Board)

Install Bull Board for a real-time UI dashboard over the DLQ:
```bash
npm install @bull-board/nestjs @bull-board/api @bull-board/express
```

---

## Eventual Consistency Strategy

### The Challenge

Events from the same order can arrive out of order or concurrently:
- `SHIPMENT_DISPATCHED` may arrive before `ORDER_CREATED` is fully processed
- 100 concurrent workers may process two events for the same `order_id` simultaneously

### Our Approach: Optimistic Append with Stub Creation

**1. Stub-first creation:**
When a worker finds no MongoDB document for an `order_id`, it creates a minimal "stub" record immediately before making the routing call. This prevents a second concurrent worker from failing with a "not found" error.

**2. Atomic append (`$push` with `upsert`):**
```typescript
// orders.service.ts – updateEventStatus()
await this.orderModel.findOneAndUpdate(
  { order_id: orderId },
  {
    $set:  { status: orderStatus },
    $push: { event_log: eventRecord },
  },
  { upsert: true },  // create if missing (race-safe)
);
```
MongoDB's `$push` is atomic – two workers can append events to the same order document simultaneously without overwriting each other's data.

**3. Idempotency prevents double-processing:**
The Redis `SET NX` lock ensures that even if the same event is delivered twice (e.g., due to a network retry from the producer), it is only processed once. The event log remains consistent.

**4. BullMQ job-level deduplication:**
Setting `jobId: event_id` when enqueueing means BullMQ silently ignores a second `queue.add()` for the same event if the first job is still in the queue. This is the first line of defence; the Redis idempotency key is the second.

### Consistency Guarantees Summary

| Scenario | Mechanism | Guarantee |
|---|---|---|
| Duplicate HTTP submission | BullMQ `jobId` dedup | At-most-once enqueued |
| Duplicate job processing (race) | Redis SET NX | Exactly-once executed |
| Out-of-order events | Append-only `event_log` | No data loss |
| Concurrent workers same order | MongoDB `$push` atomic | No overwrites |
| Worker crashes mid-flight | BullMQ stall detection | Automatic retry |

---

## Proof of Load – Running the Evidence

The k6 script simulates two scenarios back-to-back:
- **Flash-sale burst**: 100 concurrent VUs hammering the endpoint for 30 seconds
- **Ramp-up**: 0 → 100 → 0 VUs over 40 seconds

### Step-by-step

```bash
# 1. Start the full stack
docker compose up --build -d

# 2. Wait until healthy  (checks every 10s)
docker compose ps

# 3. Run the load test (auto-removed after run)
docker compose --profile load-test run --rm k6
```

### Expected k6 output

```
═══════════════════════════════════════════════
  EVENT GATEWAY LOAD TEST RESULTS
═══════════════════════════════════════════════
  Total requests   : ~3500
  HTTP error rate  : 0.00%           ← zero failures
  p95 latency      : <150ms          ← SLO met
  Success rate     : 100.00%
  SLO breaches     : 0
  Overall          : PASS ✓
═══════════════════════════════════════════════
```

### What you'll also see in app logs (docker compose logs -f app)

Retries with exponential backoff (from the 20% routing failure simulation):
```
[WARN]  [Job abc123] Event evt-42-... failed on attempt 1: Routing Service temporarily unavailable
[LOG]   [Job abc123] Event evt-42-... → carrier=DHL route=ROUTE-1706123456-0042
```

DLQ promotion (rare, after 5 failures – proves the safety net):
```
[ERROR] [Job xyz999] MOVED TO DLQ after 5 attempts – event_id=evt-... error="Routing Service..."
```

Idempotency skip (if a duplicate is submitted):
```
[WARN]  [Job dup001] Duplicate detected – event evt-duplicate already processed. Skipping.
```

### Manual single-request test

```bash
# Generate signature
BODY='{"event_id":"test-001","event_type":"ORDER_CREATED","order_id":"ORD-0001","payload":{"amount":99.99}}'
SIG=$(echo -n "$BODY" | openssl dgst -sha256 -hmac "super-secret-key-change-in-production" | awk '{print "sha256="$2}')

curl -s -X POST http://localhost:3000/events/ingest \
  -H "Content-Type: application/json" \
  -H "X-Signature: $SIG" \
  -d "$BODY" | jq .
```

Expected:
```json
{
  "status": "accepted",
  "message": "Event queued for processing",
  "data": {
    "queued": true,
    "job_id": "test-001",
    "event_id": "test-001"
  }
}
```

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP listen port |
| `HMAC_SECRET` | _(required)_ | Shared secret for signature validation |
| `REDIS_HOST` | `redis` | Redis hostname |
| `REDIS_PORT` | `6379` | Redis port |
| `MONGODB_URI` | _(required)_ | MongoDB connection URI |
| `QUEUE_NAME` | `event-processing` | BullMQ queue name |
| `WORKER_CONCURRENCY` | `10` | Parallel jobs per worker instance |
| `JOB_MAX_ATTEMPTS` | `5` | Max retry attempts before DLQ |
| `JOB_BACKOFF_DELAY_MS` | `1000` | Base delay for exponential backoff |
| `IDEMPOTENCY_KEY_TTL_SECONDS` | `86400` | Redis idempotency key TTL (24h) |
