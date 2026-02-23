// MongoDB initialisation script
// Creates the database, collection with schema validation, and indexes.
// Runs automatically when the container first starts.

db = db.getSiblingDB('event_gateway');

db.createCollection('orders', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['order_id', 'status'],
      properties: {
        order_id: { bsonType: 'string', description: 'Unique order identifier' },
        status: {
          bsonType: 'string',
          enum: ['PENDING', 'ACTIVE', 'ROUTED', 'DELIVERED', 'FAILED'],
        },
        event_log: { bsonType: 'array' },
        metadata: { bsonType: 'object' },
      },
    },
  },
});

db.orders.createIndex({ order_id: 1 }, { unique: true });
db.orders.createIndex({ 'event_log.event_id': 1 });
db.orders.createIndex({ status: 1 });
db.orders.createIndex({ createdAt: 1 }, { expireAfterSeconds: 7776000 }); // 90-day TTL

// Seed a handful of active orders for the load test to find via contextual lookup
const seedOrders = Array.from({ length: 20 }, (_, i) => ({
  order_id: `ORD-SEED-${String(i + 1).padStart(4, '0')}`,
  status: 'ACTIVE',
  event_log: [],
  metadata: { seeded: true },
  createdAt: new Date(),
  updatedAt: new Date(),
}));

db.orders.insertMany(seedOrders);
print(`Seeded ${seedOrders.length} orders into event_gateway.orders`);
