import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';

/**
 * HmacGuard validates the `X-Signature` header on every ingest request.
 *
 * Protocol:
 *   - Client computes:  HMAC-SHA256(rawBody, sharedSecret)
 *   - Client sends:     X-Signature: sha256=<hex-digest>
 *   - Server recomputes and compares using timingSafeEqual to prevent
 *     timing-based side-channel attacks.
 *
 * Why raw body?
 *   JSON.parse + JSON.stringify normalises whitespace, which would change
 *   the byte sequence and invalidate a valid signature. NestJS rawBody
 *   captures the exact bytes as received over the wire.
 */
@Injectable()
export class HmacGuard implements CanActivate {
  private readonly logger = new Logger(HmacGuard.name);
  private readonly secret: string;

  constructor(private readonly config: ConfigService) {
    this.secret = this.config.getOrThrow<string>('HMAC_SECRET');
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context
      .switchToHttp()
      .getRequest<RawBodyRequest<Request>>();

    const signatureHeader = req.headers['x-signature'] as string | undefined;

    if (!signatureHeader) {
      throw new UnauthorizedException('Missing X-Signature header');
    }

    const [scheme, clientDigest] = signatureHeader.split('=');

    if (scheme !== 'sha256' || !clientDigest) {
      throw new UnauthorizedException(
        'X-Signature must be in format: sha256=<hex>',
      );
    }

    const rawBody = req.rawBody;

    if (!rawBody || rawBody.length === 0) {
      throw new UnauthorizedException('Empty request body');
    }

    const serverDigest = createHmac('sha256', this.secret)
      .update(rawBody)
      .digest('hex');

    // Constant-time comparison to prevent timing attacks
    const clientBuf = Buffer.from(clientDigest, 'hex');
    const serverBuf = Buffer.from(serverDigest, 'hex');

    if (
      clientBuf.length !== serverBuf.length ||
      !timingSafeEqual(clientBuf, serverBuf)
    ) {
      this.logger.warn(
        `HMAC validation failed for request from ${req.ip}`,
      );
      throw new UnauthorizedException('Invalid signature');
    }

    return true;
  }
}
