// F-06-9 CS 다시 보내기·알림 미도달 목록 모듈(SCR-045, notify §4.10.1, ADR-0389).
// 원천은 core-svc notify 내부 HTTP 하나이고, 여기서는 권한·재인증·감사·멱등·CS 건만 맡는다.
// PEAKET_CORE_HTTP_URL이 없으면(시험·local 일부) core 포트를 비워 두고 목록·다시 보내기가 503이다(0건으로 속이지 않는다).
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { CLOCK, type Clock, createExternalHttpClient } from '@peaket/platform';
import type { ApprovalReauthVerifier } from '../payouts/index.js';
import { HttpNotificationDeliveryCore } from './adapters/http-core-notification-deliveries.js';
import { NotificationDeliveries } from './application/notification-deliveries.js';
import { NOTIFICATION_DELIVERIES_CORE, type NotificationAudit, type NotificationDeliveryCore, type NotificationUndeliveredCases } from './domain/ports.js';
import { NOTIFICATION_DELIVERIES_REAUTH, NotificationDeliveriesController } from './inbound/notification-deliveries.controller.js';

export interface NotificationDeliveriesModuleOptions {
  readonly core?: NotificationDeliveryCore | undefined;
  readonly reauth?: ApprovalReauthVerifier | undefined;
  readonly cases?: NotificationUndeliveredCases | undefined;
  readonly audit: NotificationAudit;
  readonly env?: Record<string, string | undefined>;
}

/** PEAKET_CORE_HTTP_URL이 있으면 내부 HTTP 클라이언트를, 없으면 undefined(503)를 준다 */
export function notificationCoreFromEnv(env: Record<string, string | undefined> = process.env): NotificationDeliveryCore | undefined {
  const url = env.PEAKET_CORE_HTTP_URL?.trim();
  if (!url) return undefined;
  return new HttpNotificationDeliveryCore(createExternalHttpClient({ provider: 'core-svc', baseUrl: url, timeoutCapMs: 6_000 }), env.PEAKET_INTERNAL_TOKEN);
}

@Module({})
export class NotificationDeliveriesModule {
  static register(o: NotificationDeliveriesModuleOptions): DynamicModule {
    const core = o.core ?? notificationCoreFromEnv(o.env ?? process.env);
    const providers: Provider[] = [
      ...(core ? [{ provide: NOTIFICATION_DELIVERIES_CORE, useValue: core } satisfies Provider] : []),
      ...(o.reauth ? [{ provide: NOTIFICATION_DELIVERIES_REAUTH, useValue: o.reauth } satisfies Provider] : []),
      {
        provide: NotificationDeliveries,
        useFactory: (clock: Clock) =>
          new NotificationDeliveries({
            ...(core ? { core } : {}),
            audit: o.audit,
            ...(o.cases ? { cases: o.cases } : {}),
            clock,
            log: { warn: (obj, msg) => console.warn(JSON.stringify({ ...obj, msg })) },
          }),
        inject: [CLOCK],
      },
    ];
    return { module: NotificationDeliveriesModule, controllers: [NotificationDeliveriesController], providers };
  }
}
