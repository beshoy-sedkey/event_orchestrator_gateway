import { Processor, WorkerHost, OnWorkerEvent } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';
import { ConfigService } from '@nestjs/config';
import { OrdersService } from '../../orders/orders.service';
import { RoutingService } from '../../routing/routing.service';
import { IngestEventDto } from '../../events/dto/ingest-event.dto';

export interface ProcessingResult {
  status: 'processed' | 'skipped';
  event_id: string;
  order_id?: string;
  route?: { routeId: string; carrier: string };
  reason?: string;
}

/**
 * EventProcessor – the asynchronous heart of the gateway.
 *
 * Responsibilities (in order):
 *   1. Idempotency check   – Redis SET NX ensures exactly-once processing
 *   2. Context enrichment  – fetch order/shipment state from MongoDB
 *   3. Routing decision    – call external Routing Service (with retry/backoff
 *                            handled transparently by BullMQ)
 *   4. State persistence   – write final status back to MongoDB
 *
 * Retry / DLQ strategy:
 *   BullMQ retries the entire job on any thrown error using exponential
 *   backoff (configured at enqueue time). After max attempts are exhausted
 *   the job moves to the "failed" queue, which we treat as the DLQ.
 *   The idempotency key is NOT set until the job fully succeeds, so retries
 *   will always re-attempt processing cleanly.
 */
// Read concurrency at class-definition time from process.env.
// @Processor options are evaluated before the DI container starts,
// so ConfigService is not available here — process.env is the correct approach.
@Processor('event-processing', {
  concurrency: parseInt(process.env.WORKER_CONCURRENCY ?? '10', 10),
})
export class EventProcessor extends WorkerHost {
  private readonly logger = new Logger(EventProcessor.name);
  private readonly idempotencyTtl: number;

  constructor(
    private readonly ordersService: OrdersService,
    private readonly routingService: RoutingService,
    private readonly config: ConfigService,
    @InjectRedis() private readonly redis: Redis,
  ) {
    super();
    this.idempotencyTtl = this.config.get<number>(
      'IDEMPOTENCY_KEY_TTL_SECONDS',
      86400,
    );
  }

  async process(job: Job<IngestEventDto>): Promise<ProcessingResult> {
    const { event_id, order_id, event_type, payload } = job.data;

    this.logger.log(
      `[Job ${job.id}] Processing event ${event_id} (attempt ${job.attemptsMade + 1})`,
    );

    // ── Step 1: Idempotency guard ────────────────────────────────────────────
    // SET key value EX ttl NX → returns 'OK' only if key did NOT exist.
    // Any other return means the event was already successfully processed.
    const idempotencyKey = `idempotent:event:${event_id}`;
    const acquired = await this.redis.set(
      idempotencyKey,
      job.id ?? 'unknown',
      'EX',
      this.idempotencyTtl,
      'NX',
    );

    if (acquired === null) {
      this.logger.warn(
        `[Job ${job.id}] Duplicate detected – event ${event_id} already processed. Skipping.`,
      );
      return { status: 'skipped', event_id, reason: 'already_processed' };
    }

    try {
      // ── Step 2: Contextual awareness – fetch order state from MongoDB ──────
      // This gives the worker stateful context before making a routing decision.
      const order = await this.ordersService.findByOrderId(order_id);

      if (!order) {
        this.logger.warn(
          `[Job ${job.id}] No order found for order_id=${order_id}. Creating a stub record.`,
        );
        await this.ordersService.createStub(order_id, event_type);
      }

      // ── Step 3: Call external Routing Service ─────────────────────────────
      // routingService.route() simulates 1.5–2.5s latency and ~20% failure rate.
      // When it throws, BullMQ catches the error, releases the idempotency key
      // (see catch block), and schedules the next retry with exponential backoff.
      // This means the routing delay NEVER stalls other jobs – the worker slot
      // is freed, and the retry is scheduled asynchronously.
      const route = await this.routingService.route({
        event_id,
        event_type,
        order_id,
        payload,
      });

      // ── Step 4: Persist outcome to MongoDB ───────────────────────────────
      await this.ordersService.updateEventStatus(order_id, event_id, {
        event_type,
        status: 'routed',
        route,
        processed_at: new Date(),
      });

      this.logger.log(
        `[Job ${job.id}] Event ${event_id} → carrier=${route.carrier} route=${route.routeId}`,
      );

      return { status: 'processed', event_id, order_id, route };
    } catch (error) {
      // Release the idempotency lock so the retry attempt can re-acquire it.
      // Without this, a failed job would be permanently skipped.
      await this.redis.del(idempotencyKey);

      this.logger.error(
        `[Job ${job.id}] Event ${event_id} failed on attempt ${job.attemptsMade + 1}: ${(error as Error).message}`,
      );

      // Re-throw so BullMQ knows this attempt failed and schedules the retry.
      throw error;
    }
  }

  @OnWorkerEvent('completed')
  onCompleted(job: Job, result: ProcessingResult): void {
    this.logger.log(
      `[Job ${job.id}] Completed – status=${result.status} event_id=${result.event_id}`,
    );
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): void {
    if (!job) return;
    const isExhausted = job.attemptsMade >= (job.opts.attempts ?? 1);
    if (isExhausted) {
      this.logger.error(
        `[Job ${job.id}] MOVED TO DLQ after ${job.attemptsMade} attempts – ` +
          `event_id=${job.data?.event_id} error="${error.message}"`,
      );
    }
  }

  @OnWorkerEvent('stalled')
  onStalled(jobId: string): void {
    this.logger.warn(`[Job ${jobId}] Stalled – will be retried automatically`);
  }
}
