import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { IngestEventDto } from './dto/ingest-event.dto';

export interface EnqueueResult {
  queued: boolean;
  job_id: string;
  event_id: string;
}

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);
  private readonly queueName: string;
  private readonly maxAttempts: number;
  private readonly backoffDelay: number;

  constructor(
    @InjectQueue('event-processing') private readonly queue: Queue,
    private readonly config: ConfigService,
  ) {
    this.queueName = this.config.get<string>('QUEUE_NAME', 'event-processing');
    this.maxAttempts = this.config.get<number>('JOB_MAX_ATTEMPTS', 5);
    this.backoffDelay = this.config.get<number>('JOB_BACKOFF_DELAY_MS', 1000);
  }

  async enqueue(dto: IngestEventDto): Promise<EnqueueResult> {
    /**
     * Using event_id as the BullMQ jobId provides first-layer deduplication:
     * if the same event is submitted twice before the first job is picked up,
     * BullMQ silently discards the duplicate add (returns the existing job).
     * The worker applies a second-layer Redis idempotency key to cover the
     * edge case where the first job already completed but a retry arrives.
     */
    const job = await this.queue.add('process-event', dto, {
      jobId: dto.event_id, // deduplication key
      attempts: this.maxAttempts,
      backoff: {
        type: 'exponential',
        delay: this.backoffDelay, // 1s → 2s → 4s → 8s → 16s
      },
      removeOnComplete: { count: 500 }, // keep last 500 completed for audit
      removeOnFail: false,              // retain ALL failed jobs as the DLQ
    });

    this.logger.debug(`Enqueued event ${dto.event_id} → job ${job.id}`);

    return {
      queued: true,
      job_id: job.id!,
      event_id: dto.event_id,
    };
  }
}
