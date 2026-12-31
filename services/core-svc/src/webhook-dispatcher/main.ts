// 파트너 웹훅 발송 전용 파드 core-webhook-dispatcher의 시작점(core-svc 패키지의 다른 진입점, docs/architecture.md §3.1, docs/features/notify.md §2).
// 실행 명령: node --import @peaket/platform/telemetry/register dist/webhook-dispatcher/main.js
// core-svc의 다른 일(팬·파트너 API, 알림 발송, 사건 소비)은 싣지 않는다. core-svc는 PEAKET_WEBHOOK_WORKER=off로 두어 이 파드만 보낸다.
// 온세일 윈도우의 재시도 미루기는 제어 설정 토픽(control.settings)으로 받는다. 신원 처리기가 없어 종료 세션 토픽은 읽지 않는다(ADR-0334 결정 2).
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { createDatabase, createService, isBackgroundWorkPaused, onSigterm, shutdownInOrder, systemClock } from '@peaket/platform';
import { startServiceControlSync } from '@peaket/platform/stream-worker';
import { assertDatabaseRole } from '../modules/catalog/index.js';
import { DrizzleWebhookStore, HttpsWebhookTransport, PromPartnerInboxSignals, WebhookDispatcher, WebhookWorker, webhookDeadCounter } from '../modules/notify/index.js';
import { loadWebhookDispatcherConfig } from './config.js';

const SERVICE = 'core-webhook-dispatcher';
/** 발송기 하나가 쓰는 연결 수(core-svc의 발송 연결 묶음과 같다) */
const POOL_MAX = 4;

@Module({})
class WebhookDispatcherModule {}

const { databaseUrl } = loadWebhookDispatcherConfig(process.env);
const service = await createService({ name: SERVICE, env: process.env, clock: systemClock, module: WebhookDispatcherModule });
const database = createDatabase({ url: databaseUrl, applicationName: SERVICE, max: POOL_MAX });
await assertDatabaseRole(database, 'core_notify');

const inboxSignals = new PromPartnerInboxSignals().register(service.metrics.registry);
const dead = webhookDeadCounter();
service.metrics.registry.registerMetric(dead);

const controlSync = startServiceControlSync(service, process.env, { sessions: false });
const dispatcher = new WebhookDispatcher({
  store: new DrizzleWebhookStore(database, inboxSignals),
  transport: new HttpsWebhookTransport(),
  clock: systemClock,
  isRetryPaused: () => isBackgroundWorkPaused(controlSync?.sync.settings, 'webhook-retry'),
  onDead: () => dead.inc(),
});
const worker = new WebhookWorker(dispatcher, systemClock);

onSigterm(() =>
  shutdownInOrder({
    // 보내던 웹훅은 끊기면 발송 임대(2분)가 끝난 뒤 다른 파드가 다시 보낸다
    stop: () => {
      worker.stop();
      return [];
    },
    closeService: () => service.close(),
    closeConnections: () => [controlSync?.close(), database.close()],
    onError: (err) => service.logger.error({ err }, `${SERVICE} 종료 실패`),
  }),
);
await service.listen();
worker.start();
service.logger.info({ kind: 'webhook-dispatcher-started' }, '웹훅 발송 시작');
