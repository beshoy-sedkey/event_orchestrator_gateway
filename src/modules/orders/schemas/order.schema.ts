import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type OrderDocument = HydratedDocument<Order>;

export enum OrderStatus {
  PENDING = 'PENDING',
  ACTIVE = 'ACTIVE',
  ROUTED = 'ROUTED',
  DELIVERED = 'DELIVERED',
  FAILED = 'FAILED',
}

@Schema({ timestamps: true })
export class EventRecord {
  @Prop({ required: true })
  event_id: string;

  @Prop({ required: true })
  event_type: string;

  @Prop({ required: true, enum: OrderStatus, default: OrderStatus.PENDING })
  status: OrderStatus;

  @Prop({ type: Object })
  route: { routeId: string; carrier: string };

  @Prop()
  processed_at: Date;
}

const EventRecordSchema = SchemaFactory.createForClass(EventRecord);

@Schema({ collection: 'orders', timestamps: true })
export class Order {
  @Prop({ required: true, unique: true, index: true })
  order_id: string;

  @Prop({ required: true, enum: OrderStatus, default: OrderStatus.ACTIVE })
  status: OrderStatus;

  @Prop({ type: [EventRecordSchema], default: [] })
  event_log: EventRecord[];

  @Prop({ type: Object, default: {} })
  metadata: Record<string, unknown>;
}

export const OrderSchema = SchemaFactory.createForClass(Order);

// Compound index for efficient event_id lookup within an order
OrderSchema.index({ 'event_log.event_id': 1 });
