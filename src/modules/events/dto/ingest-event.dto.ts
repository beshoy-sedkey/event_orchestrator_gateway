import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsObject,
  IsOptional,
} from 'class-validator';

export enum EventType {
  ORDER_CREATED = 'ORDER_CREATED',
  ORDER_UPDATED = 'ORDER_UPDATED',
  SHIPMENT_DISPATCHED = 'SHIPMENT_DISPATCHED',
  SHIPMENT_DELIVERED = 'SHIPMENT_DELIVERED',
  SHIPMENT_FAILED = 'SHIPMENT_FAILED',
  COURIER_OUTAGE = 'COURIER_OUTAGE',
}

export class IngestEventDto {
  @IsString()
  @IsNotEmpty()
  event_id: string;

  @IsEnum(EventType)
  event_type: EventType;

  @IsString()
  @IsNotEmpty()
  order_id: string;

  @IsObject()
  payload: Record<string, unknown>;

  @IsString()
  @IsOptional()
  source?: string;
}
