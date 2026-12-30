import { type DynamicModule, Module } from '@nestjs/common';
import type { OrderTrails } from './application/order-trail.js';
import { OrderTrailsController } from './inbound/order-trails.controller.js';
import { ORDER_TRAILS } from './tokens.js';

@Module({})
export class OrderTrailsModule {
  static register(trails: OrderTrails): DynamicModule {
    return { module: OrderTrailsModule, controllers: [OrderTrailsController], providers: [{ provide: ORDER_TRAILS, useValue: trails }] };
  }
}
