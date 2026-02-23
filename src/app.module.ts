import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { BullModule } from '@nestjs/bullmq';
import { EventsModule } from './modules/events/events.module';
import { QueueModule } from './modules/queue/queue.module';
import { OrdersModule } from './modules/orders/orders.module';
import { RoutingModule } from './modules/routing/routing.module';
import { HealthModule } from './modules/health/health.module';

@Module({
  imports: [
    // Global config – loaded once, available everywhere via ConfigService
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    // MongoDB connection – URI injected from env
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        uri: cfg.getOrThrow<string>('MONGODB_URI'),
      }),
    }),

    // BullMQ Redis connection – registered globally so all modules share it
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        connection: {
          host: cfg.getOrThrow<string>('REDIS_HOST'),
          port: cfg.getOrThrow<number>('REDIS_PORT'),
          // Reconnect strategy: exponential up to 30s cap
          retryStrategy: (times: number) =>
            Math.min(times * 200, 30_000),
        },
      }),
    }),

    EventsModule,
    QueueModule,
    OrdersModule,
    RoutingModule,
    HealthModule,
  ],
})
export class AppModule {}
