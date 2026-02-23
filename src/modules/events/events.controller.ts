import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  UseGuards,
  Logger,
} from '@nestjs/common';
import { EventsService, EnqueueResult } from './events.service';
import { IngestEventDto } from './dto/ingest-event.dto';
import { HmacGuard } from './guards/hmac.guard';

interface IngestResponse {
  status: 'accepted';
  message: string;
  data: EnqueueResult;
}

/**
 * EventsController – the "thin" ingestion layer.
 *
 * Design contract:
 *   1. Validate HMAC signature (guard)            → reject bad actors instantly
 *   2. Validate payload shape (ValidationPipe)   → reject malformed events
 *   3. Push job to Redis queue (service)         → non-blocking, < 1ms
 *   4. Return 202 Accepted                       → target: < 150ms total
 *
 * No database calls happen here. The endpoint is deliberately anemic so
 * that 1000 req/s hammering from a flash sale absorbs instantly.
 */
@Controller('events')
export class EventsController {
  private readonly logger = new Logger(EventsController.name);

  constructor(private readonly eventsService: EventsService) {}

  @Post('ingest')
  @HttpCode(HttpStatus.ACCEPTED) // 202 – payload accepted, not yet processed
  @UseGuards(HmacGuard)
  async ingest(@Body() dto: IngestEventDto): Promise<IngestResponse> {
    this.logger.debug(`Ingesting event ${dto.event_id} [${dto.event_type}]`);

    const result = await this.eventsService.enqueue(dto);

    return {
      status: 'accepted',
      message: 'Event queued for processing',
      data: result,
    };
  }
}
