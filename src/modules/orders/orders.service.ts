import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Order, OrderDocument, OrderStatus } from './schemas/order.schema';
import { EventType } from '../events/dto/ingest-event.dto';

export interface EventStatusUpdate {
  event_type: string;
  status: 'routed' | 'failed';
  route?: { routeId: string; carrier: string };
  processed_at: Date;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
  ) {}

  /**
   * Retrieve a live order/shipment record from MongoDB.
   * This provides the worker with the contextual state it needs to make
   * an informed routing decision (e.g. is the order still active? already routed?).
   */
  async findByOrderId(orderId: string): Promise<OrderDocument | null> {
    return this.orderModel.findOne({ order_id: orderId }).exec();
  }

  /**
   * Create a minimal stub when an event arrives for an unknown order_id.
   * This supports eventual consistency: the order creation event may still
   * be in-flight in another queue when the shipment event arrives.
   */
  async createStub(orderId: string, triggerEvent: EventType): Promise<OrderDocument> {
    this.logger.log(`Creating stub order for order_id=${orderId}`);
    const stub = new this.orderModel({
      order_id: orderId,
      status: OrderStatus.ACTIVE,
      metadata: { stub: true, created_by_event: triggerEvent },
    });
    return stub.save();
  }

  /**
   * Append an event processing result to the order's event_log.
   *
   * Uses findOneAndUpdate with $push to atomically append – safe for
   * concurrent workers processing different events for the same order.
   * The upsert:true ensures the order document exists even in the rare
   * case where createStub hasn't completed yet (race condition safety net).
   */
  async updateEventStatus(
    orderId: string,
    eventId: string,
    update: EventStatusUpdate,
  ): Promise<void> {
    const orderStatus =
      update.status === 'routed' ? OrderStatus.ROUTED : OrderStatus.FAILED;

    await this.orderModel.findOneAndUpdate(
      { order_id: orderId },
      {
        $set: { status: orderStatus },
        $push: {
          event_log: {
            event_id: eventId,
            event_type: update.event_type,
            status: orderStatus,
            route: update.route,
            processed_at: update.processed_at,
          },
        },
      },
      { upsert: true, new: true },
    );

    this.logger.debug(
      `Order ${orderId} → status=${orderStatus} (event ${eventId})`,
    );
  }
}
