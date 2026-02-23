import { Injectable, Logger } from '@nestjs/common';

export interface RoutingInput {
  event_id: string;
  event_type: string;
  order_id: string;
  payload: Record<string, unknown>;
}

export interface RoutingResult {
  routeId: string;
  carrier: string;
  estimatedDeliveryDays: number;
}

const CARRIERS = ['FedEx', 'UPS', 'DHL', 'USPS', 'Aramex'];

/**
 * RoutingService – simulates an external courier routing dependency.
 *
 * Simulation parameters (intentionally configurable for demo clarity):
 *   - Baseline latency:  1500ms – 2500ms (mimics real-world 2s baseline)
 *   - Failure rate:      ~20% (drives retry/backoff demonstrations)
 *
 * In production this would be an HTTP client (axios/fetch) calling a
 * third-party logistics API. The same retry guarantee applies because
 * BullMQ catches ANY thrown error and applies backoff before re-processing.
 *
 * Exponential backoff schedule (JOB_BACKOFF_DELAY_MS=1000, attempts=5):
 *   Attempt 1: immediate
 *   Attempt 2: +1s
 *   Attempt 3: +2s
 *   Attempt 4: +4s
 *   Attempt 5: +8s   → DLQ if still failing
 */
@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);

  async route(input: RoutingInput): Promise<RoutingResult> {
    // Simulate realistic network latency: 1.5s baseline ± 1s jitter
    const latency = 1_500 + Math.random() * 1_000;
    await this.simulateDelay(latency);

    // ~20% transient failure rate – forces BullMQ retry/backoff in action
    if (Math.random() < 0.2) {
      throw new RoutingServiceError(
        `Routing Service temporarily unavailable for event ${input.event_id}. Retrying with backoff.`,
      );
    }

    const carrier = CARRIERS[Math.floor(Math.random() * CARRIERS.length)];
    const result: RoutingResult = {
      routeId: `ROUTE-${Date.now()}-${input.order_id.slice(-4)}`,
      carrier,
      estimatedDeliveryDays: Math.floor(Math.random() * 5) + 1,
    };

    this.logger.debug(
      `Routed event ${input.event_id} → ${result.carrier} (${latency.toFixed(0)}ms)`,
    );

    return result;
  }

  private simulateDelay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * Typed error so the processor can distinguish routing failures
 * from other unexpected errors if needed for observability.
 */
export class RoutingServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoutingServiceError';
  }
}
