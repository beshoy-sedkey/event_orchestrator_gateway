import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import type { Request, Response } from 'express';

const TARGET_MS = 150;

/**
 * ResponseTimeInterceptor logs every request's duration and injects
 * an `X-Response-Time` header into every response.
 *
 * It also emits a WARN log when the ingestion endpoint exceeds the
 * 150ms SLO, which is immediately visible during load testing.
 */
@Injectable()
export class ResponseTimeInterceptor implements NestInterceptor {
  private readonly logger = new Logger('ResponseTime');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const start = Date.now();
    const ctx = context.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    return next.handle().pipe(
      tap(() => {
        const duration = Date.now() - start;
        res.setHeader('X-Response-Time', `${duration}ms`);

        const logLine = `${req.method} ${req.url} → ${res.statusCode} (${duration}ms)`;

        if (req.url.includes('/events/ingest') && duration > TARGET_MS) {
          this.logger.warn(`SLO BREACH: ${logLine} [target: <${TARGET_MS}ms]`);
        } else {
          this.logger.log(logLine);
        }
      }),
    );
  }
}
