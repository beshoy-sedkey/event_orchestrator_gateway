import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { RedisModule } from '@nestjs-modules/ioredis';
import { ConfigService } from '@nestjs/config';
import { HealthController } from './health.controller';

@Module({
  imports: [
    TerminusModule,
    RedisModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (cfg: ConfigService) => ({
        type: 'single',
        url: `redis://${cfg.getOrThrow('REDIS_HOST')}:${cfg.getOrThrow('REDIS_PORT')}`,
      }),
    }),
  ],
  controllers: [HealthController],
})
export class HealthModule {}
