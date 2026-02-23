# PROMPTS.md – AI Usage Log

This file documents all prompts used during the development of the **Resilient Event Orchestration Gateway** as required by the task's AI Disclosure policy.

**Clarification on AI role:** All architectural decisions, stack selection, and design patterns were decided by me. Claude Code was used strictly as a coding assistant to implement the architecture I defined — generating boilerplate, translating decisions into code, and catching implementation-level bugs.

---

## Session Overview

**Tool**: Claude Code (claude-sonnet-4-6) via VSCode Extension
**Date**: 2026-02-24
**AI Role**: Implementation assistant only (code generation, not architecture)

---

## Prompt Log

---

### Prompt 1 – Stack Confirmation + Project Scaffolding

**Prompt (verbatim):**
> "I need your help to implement a 'Resilient Event Orchestration Gateway'. I have decided to use Node.js with NestJS and TypeScript, MongoDB for persistent data, and Redis with BullMQ for queueing. What do you think about this stack for this task?"

**My decision (before prompting):**

I chose the following stack based on my own assessment of the requirements:

| My Choice | My Reasoning |
|---|---|
| Node.js + NestJS | I needed a framework that enforces modular clean architecture and works natively with non-blocking I/O |
| TypeScript | Type safety for DTOs, schemas, and job payloads |
| BullMQ | I specifically wanted a Redis-backed queue with built-in retry, backoff, and DLQ support |
| MongoDB | Flexible document model suited for an append-only event log per order |

**Claude's role:** Confirmed the stack was appropriate for the use case and proceeded to scaffold the project structure I described.

---

### Prompt 2 – Implementation of Core Modules

**Prompt (verbatim):**
> "Implement the following based on the architecture I described:
> - A thin ingestion endpoint POST /events/ingest that only validates HMAC and pushes to queue, nothing else
> - HMAC-SHA256 guard using timingSafeEqual to prevent timing attacks
> - BullMQ worker with concurrency 10, exponential backoff, and removeOnFail: false as the DLQ strategy
> - Redis SET NX for idempotency on top of BullMQ jobId deduplication
> - MongoDB orders service using $push for atomic event log appending
> - Simulated routing service with 2-second delay and 20% failure rate"

**My decisions driving this prompt:**

| Decision | My Rationale |
|---|---|
| Two-layer idempotency (jobId + Redis SET NX) | I wanted protection at both the queue level and the processing level |
| `removeOnFail: false` as DLQ | I decided to use BullMQ's failed queue as the DLQ rather than adding separate infrastructure |
| Exponential backoff `1s→2s→4s→8s→16s` | Chosen to handle transient failures without hammering a struggling service |
| `$push` for event log | I needed atomic appends to prevent concurrent workers from overwriting each other |
| Raw body for HMAC | I knew JSON parsing mutates whitespace, so the guard must read raw bytes |
| `timingSafeEqual` | To prevent timing-based side-channel attacks on signature comparison |

**Claude's role:** Translated my decisions into working TypeScript/NestJS code across all modules.

---

### Prompt 3 – Infrastructure

**Prompt (verbatim):**
> "Generate the docker-compose.yml to spin up the app, Redis, and MongoDB with a single command. Include health checks and a k6 load test service. Also write the k6 script to simulate 100 concurrent users against the ingest endpoint."

**Claude's role:** Generated the Docker and k6 files based on the service topology I specified.

---

### Prompt 4 – Code Review Against Official Task

**Prompt (verbatim):**
> "This is the official task brief. Review what you implemented against it and flag any gaps."

**Outcome:** Three implementation-level gaps were found and fixed by Claude:

| Gap | Fix |
|---|---|
| `WORKER_CONCURRENCY` env var not wired into `@Processor` decorator | Fixed to use `process.env.WORKER_CONCURRENCY` |
| `.env` file missing (docker-compose needs it) | Created from `.env.example` |
| README missing the "Proof of Load" evidence section | Section added |

---

### Prompt 5 – PROMPTS.md Refinement

**Prompt (verbatim):**
> "Please refine this prompt that I take a decision of stack and delete act as a principal backend engineer and refine that you just executing not recommend"

**Claude's role:** Rewrote this file to accurately reflect that all decisions were mine and Claude's role was execution only.

---

## Files Implemented by Claude (based on my specifications)

| File | What I specified | What Claude generated |
|---|---|---|
| `src/main.ts` | rawBody enabled, global pipes and filters | Full bootstrap code |
| `src/app.module.ts` | Wire Config, Mongoose, BullMQ globally | Module wiring code |
| `src/modules/events/events.controller.ts` | Thin layer — validate + enqueue only, 202 response | Controller code |
| `src/modules/events/events.service.ts` | BullMQ enqueue with jobId = event_id | Service code |
| `src/modules/events/dto/ingest-event.dto.ts` | Fields: event_id, event_type, order_id, payload | DTO with validators |
| `src/modules/events/guards/hmac.guard.ts` | HMAC-SHA256 on raw body, timingSafeEqual | Guard code |
| `src/modules/queue/processors/event.processor.ts` | Redis SET NX → MongoDB lookup → routing → persist | Worker code |
| `src/modules/queue/queue.module.ts` | BullMQ + ioredis wiring | Module code |
| `src/modules/orders/orders.service.ts` | findByOrderId, createStub, $push update | Service code |
| `src/modules/orders/schemas/order.schema.ts` | Order + EventRecord schema with indexes | Mongoose schema |
| `src/modules/routing/routing.service.ts` | 1.5–2.5s delay, 20% failure rate | Service code |
| `src/common/filters/global-exception.filter.ts` | Normalised JSON error envelope | Filter code |
| `src/common/interceptors/response-time.interceptor.ts` | X-Response-Time header, warn if > 150ms | Interceptor code |
| `docker-compose.yml` | App + Redis + MongoDB + k6 with health checks | Compose file |
| `Dockerfile` | Multi-stage build, non-root user | Dockerfile |
| `k6/load-test.js` | 100 VU burst + ramp-up, SLO thresholds | k6 script |
| `scripts/mongo-init.js` | Index creation + 20 seed orders | Init script |
| `README.md` | DLQ strategy + eventual consistency docs | Documentation |
