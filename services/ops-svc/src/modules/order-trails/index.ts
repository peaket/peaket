// 주문 이력 찾기의 공개 면(ADR-0679).
export { GrpcOrderTrails, UnavailableOrderTrails } from './adapters/grpc-order-trails.js';
export type { OrderTrail, OrderTrails } from './application/order-trail.js';
export { OrderTrailsModule } from './order-trails.module.js';
