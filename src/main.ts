import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { ResponseTimeInterceptor } from './common/interceptors/response-time.interceptor';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create(AppModule, {
    // Required for HMAC signature validation against the raw body bytes.
    // Without this, JSON parsing mutates whitespace, breaking the signature.
    rawBody: true,
    logger: ['error', 'warn', 'log', 'debug'],
  });

  // Strict DTO validation: strip unknown properties, throw on bad input
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new ResponseTimeInterceptor());

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  logger.log(`Event Gateway listening on port ${port}`);
}

bootstrap();
