import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { RedisModule } from '@nestjs-modules/ioredis';
import { ConfigService } from '@nestjs/config';
import { EventProcessor } from './processors/event.processor';
import { OrdersModule } from '../orders/orders.module';
import { RoutingModule } from '../routing/routing.module';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'event-processing',
    }),

    // Dedicated Redis client for idempotency key management.
    // Separate from BullMQ's connection so queue failures don't affect
    // idempotency checks (and vice versa).
    RedisModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        type: 'single',
        url: `redis://${cfg.getOrThrow('REDIS_HOST')}:${cfg.getOrThrow('REDIS_PORT')}`,
      }),
    }),

    OrdersModule,
    RoutingModule,
  ],
  providers: [EventProcessor],
})
export class QueueModule {}
