// F-06-9-load L1 흐름 정합(N-T32 ⑯·⑰·⑲·⑳): 초당 28 예매를 가상 90초 동안 넣고 운영 조립(실제 PostgreSQL 18·운영 워커·입구·원장·전송기·
// 결과 보고 서명 검증)이 잃음·중복 없이 끝내는지, SES 429·Solapi 한도·허용 IP 거절을 재시도·대체로 흡수하는지, 운영 바퀴 규칙의 가상 시간 지연이
// 5분 안인지, 비용·예산·라벨이 맞는지 본다. 시계는 고정이다(바퀴 안에서 시계가 멈춘다). 실제 시간 p99는 L2 측정(test-sim/nt32-load.sim.test.ts) 몫이다.
// 정본: docs/features/notify.md §4.1·§4.4·§4.10.4('부하 시험'·'부하 시험 무대' ①)·§10·§11('예매 확정 알림이 5분 안에 나간다')·§12('로그')·§14 N-T32,
//       docs/review/plans/F-06-9-load.md §2·§3·§5.
// 무대 크기(계획 §2 어림): 90초 × 28 = 2,520 예매, 파드 둘. 무대 값 가운데 정본에 없는 것은 [시험 무대 가정]이라 적는다.
// Docker가 필요하다(컨테이너 하나, 몇 분). CI ci-node의 core 통합 단계가 돈다.
import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  canonCostKrw,
  collectNt32,
  createNt32Stage,
  NT32_SES_RATE_PER_SEC,
  NT32_LATENCY_TARGET_S,
  percentile,
  piiTokens,
  roundIntervalMs,
  runVirtual,
  type Nt32Config,
  type Nt32Result,
  type Nt32Run,
  type Nt32Stage,
} from './nt32-harness.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** 2026-12-10 12:00 KST(밤·광고 규칙·달 경계와 겹치지 않는 낮) */
const START = Date.parse('2026-12-10T12:00:00+09:00');
/** 정본 §4.10.4 원화 환산 기본값 [가정] */
const KRW_PER_USD = 1_400;
/** 끝자리 0·1·2 = 30% 문자 대체(정본 §4.10.4) */
const FALLBACK_DIGITS = '012';

let pg: PostgresContainer | undefined;
let stage: Nt32Stage;
let run: Nt32Run;
let result: Nt32Result;

beforeAll(async () => {
  // 바퀴 간격은 운영 상수를 읽는다(기준 트리에는 없어서 여기서 멈춘다). 바퀴 안에서 시계가 멈추므로 SES 계정 버킷 용량은
  // 초당 쿼터 × 바퀴 간격으로 준다(실제 시계면 바퀴 동안 버킷이 다시 찬다) [시험 무대 가정]
  const interval = roundIntervalMs();
  const cfg: Nt32Config = {
    clockMode: 'virtual',
    startMs: START,
    seconds: 90,
    pods: 2,
    // 파드마다의 우리 쪽 한도: SES는 §4.4 운영 쿼터 [추정], Solapi는 정본 값이 없어 같은 값을 쓴다 [시험 무대 가정]
    mailRatePerSec: NT32_SES_RATE_PER_SEC,
    smsRatePerSec: NT32_SES_RATE_PER_SEC,
    sesBurst: (NT32_SES_RATE_PER_SEC * interval) / SECOND,
    // 주소 500개에 하나(0.2%)는 SES가 영구 거절한다 [시험 무대 가정]
    sesRejectEvery: 500,
    // 고장 창 [시험 무대 가정]: SES 계정 막힘 20~30초, Solapi 일일 한도 40~50초, 허용 IP 거절 60~65초
    sesThrottleWindows: [{ fromMs: START + 20 * SECOND, untilMs: START + 30 * SECOND }],
    solapiFaults: [
      { kind: 'daily-limit', fromMs: START + 40 * SECOND, untilMs: START + 50 * SECOND },
      { kind: 'ip-denied', fromMs: START + 60 * SECOND, untilMs: START + 65 * SECOND },
    ],
    // 예산 1.2만 원 [시험 무대 가정]: 예매 하나가 약 15원이라 실행 중간(약 800번째 예매)에 100%를 넘는다
    monthlyBudgetKrw: 12_000,
    krwPerUsd: KRW_PER_USD,
    // 100건에 하나는 같은 사건이 한 번 더 온다(Kafka 다시 전달) [시험 무대 가정]
    redeliverEvery: 100,
  };
  pg = await startPostgres();
  stage = await createNt32Stage(pg, cfg);
  run = await runVirtual(stage, { maxDrainMs: 10 * MINUTE });
  result = await collectNt32(stage);
}, 900_000);

afterAll(async () => {
  await stage?.close();
  pg?.stop();
});

const sentAtMs = (d: { sent_at: Date }) => d.sent_at.getTime();

describe('F-06-9-load N-T32 L1 흐름 정합(가상 90초, 실제 PostgreSQL)', () => {
  test('N-T32 ⑯ 초당 28 예매를 가상 90초 넣으면 운영 조립이 잃음·중복 없이 모두 끝내고 SES 429·Solapi 한도·IP 거절을 재시도·대체로 흡수한다', async () => {
    const n = stage.bookings.length;
    expect(n).toBe(2_520);
    const redelivered = stage.bookings.filter((b) => b.redeliver).length;
    expect(redelivered).toBe(25);
    // 입구: 예매마다 이메일·알림톡 작업 둘, 다시 온 사건은 새 작업이 없다
    expect(run.ingested).toEqual({ created: 2 * n, duplicate: 2 * redelivered });
    // 끝에 남은 작업 0, 중복 키 2n개, 같은 키의 원장 두 줄 0
    expect(result.jobsLeft).toBe(0);
    expect(result.dedupRows).toBe(2 * n);
    expect(result.duplicateDeliveryKeys).toBe(0);
    const email = result.deliveries.filter((d) => d.requested_channel === 'EMAIL');
    const talk = result.deliveries.filter((d) => d.requested_channel === 'ALIMTALK');
    expect(email).toHaveLength(n);
    expect(talk).toHaveLength(n);
    expect(result.deliveries).toHaveLength(2 * n);

    // SES: 영구 거절 주소 몫만 DEAD, 나머지는 SENT. 두 번 보냄 0 = 흉내가 받은 MessageId 집합과 원장 SENT의 MessageId 집합이 같다
    const rejectedAccounts = stage.bookings.filter((b) => b.index % 500 === 0).map((b) => b.accountId).sort();
    expect(rejectedAccounts).toHaveLength(6);
    const emailSent = email.filter((d) => d.status === 'SENT');
    const emailDead = email.filter((d) => d.status === 'DEAD');
    expect(emailDead.map((d) => d.account_id).sort()).toEqual(rejectedAccounts);
    expect(emailSent).toHaveLength(n - rejectedAccounts.length);
    expect(email.filter((d) => d.status !== 'SENT' && d.status !== 'DEAD')).toEqual([]);
    expect(stage.ses.accepted.size).toBe(emailSent.length);
    expect(new Set(emailSent.map((d) => d.provider_message_id))).toEqual(new Set(stage.ses.accepted.keys()));
    // 막힘 창의 429를 실제로 받았고, 그 주소들은 다시 보냈다. 보통 주소는 SENT, 영구 거절 주소는 다시 보낸 뒤 400으로 DEAD다
    // (SES 흉내는 막힘 창을 영구 거절보다 먼저 보므로 영구 거절 주소도 창에서 429를 받을 수 있다, 시험 리뷰 RV-01)
    const throttledInWindow = stage.ses.throttled.filter((t) => t.reason === 'window');
    expect(throttledInWindow.length).toBeGreaterThan(0);
    const emailByAddress = new Map(stage.bookings.map((b) => [b.email, b.accountId]));
    const rejectedAddresses = new Set(stage.bookings.filter((b) => b.index % 500 === 0).map((b) => b.email));
    const sentAccounts = new Set(emailSent.map((d) => d.account_id));
    const deadAccounts = new Set(emailDead.map((d) => d.account_id));
    const throttledNormal = throttledInWindow.filter((t) => !rejectedAddresses.has(t.to));
    expect(throttledNormal.length).toBeGreaterThan(0);
    for (const t of throttledNormal) expect(sentAccounts.has(emailByAddress.get(t.to)!), `429 뒤 보내지 못한 계정 ${emailByAddress.get(t.to)}`).toBe(true);
    for (const t of throttledInWindow.filter((x) => rejectedAddresses.has(x.to))) {
      expect(deadAccounts.has(emailByAddress.get(t.to)!), `영구 거절 계정 ${emailByAddress.get(t.to)}이 DEAD가 아니다`).toBe(true);
      expect(sentAccounts.has(emailByAddress.get(t.to)!)).toBe(false);
    }

    // Solapi: 알림톡 작업은 모두 SENT, 흉내가 접수한 메시지와 원장 메시지 ID가 하나씩 맞는다
    const messages = stage.solapi.sim.messages as { messageId: string; to: string; receivedAt: string; kakaoOptions?: { disableSms?: boolean } }[];
    expect(talk.filter((d) => d.status !== 'SENT')).toEqual([]);
    expect(messages).toHaveLength(n);
    expect(new Set(talk.map((d) => d.provider_message_id))).toEqual(new Set(messages.map((m) => m.messageId)));
    // 일일 한도(429)·허용 IP(403) 거절을 받았고 그 작업들도 SENT로 끝났다(위 단언)
    const rejectedReasons = (stage.solapi.sim.rejected as { reason: string }[]).map((r) => r.reason);
    expect(rejectedReasons.filter((r) => r === 'daily-limit').length).toBeGreaterThan(0);
    expect(rejectedReasons.filter((r) => r === 'ip-denied').length).toBeGreaterThan(0);
    expect(rejectedReasons.filter((r) => r !== 'daily-limit' && r !== 'ip-denied')).toEqual([]);
    // 허용 IP 거절은 지표로 센다(라벨 없음)
    expect(result.metrics('notify_solapi_ip_denied_total').reduce((s, m) => s + m.value, 0)).toBe(rejectedReasons.filter((r) => r === 'ip-denied').length);

    // 문자 대체: 끝자리 0·1·2이고 대체를 막지 않은 요청만 결과 보고로 SMS·LMS가 되어 원장 채널이 바뀌었다(대체 작업을 따로 만들지 않는다)
    const fallbackIds = new Set(messages.filter((m) => FALLBACK_DIGITS.includes(m.to.slice(-1)) && m.kakaoOptions?.disableSms === false).map((m) => m.messageId));
    const fallbackRows = talk.filter((d) => d.channel === 'SMS' || d.channel === 'LMS');
    expect(fallbackRows.length).toBeGreaterThan(0);
    expect(new Set(fallbackRows.map((d) => d.provider_message_id))).toEqual(fallbackIds);
    // 결과 보고가 모든 알림톡 원장에 붙었다(DELIVERED 또는 대체를 막은 실패 FAILED)
    expect(talk.filter((d) => d.provider_status !== 'DELIVERED' && d.provider_status !== 'FAILED')).toEqual([]);

    // DEAD 몫만큼 CS 건 대기열 행이 있고, 모두 ops sink에 열려 DONE이다
    const deadIds = emailDead.map((d) => d.delivery_id).sort();
    expect(result.csCases.map((c) => c.delivery_id).sort()).toEqual(deadIds);
    expect(result.csCases.every((c) => c.status === 'DONE' && c.reason === 'DEAD')).toBe(true);
    expect(stage.sink.opened.map((c) => c.deliveryId).sort()).toEqual(deadIds);
    expect(result.metrics('notify_dead_total').filter((m) => m.labels.kind === 'BOOKING_CONFIRMED').reduce((s, m) => s + m.value, 0)).toBe(rejectedAccounts.length);

    // 파드 둘이 함께 보냈다(어느 한 파드만 일하지 않았다): 파드마다 이메일 발송 성공 계수가 있다
    for (const p of stage.pods) {
      const sent = (await p.registry.getMetricsAsJSON()).find((m) => m.name === 'notify_email_send_total')?.values ?? [];
      expect(sent.reduce((s, v) => s + Number(v.value), 0), `${p.name}가 보내지 않았다`).toBeGreaterThan(0);
    }
  });

  test('N-T32 ⑰ 운영 바퀴 규칙으로 돌리면 가상 시간 지연 99%가 5분 안이고 백로그가 마지막 도착 뒤 5분 안에 0이 된다', async () => {
    // 바퀴는 운영 간격마다 불렸다(시험이 간격을 따로 박지 않았다)
    const interval = roundIntervalMs();
    expect(run.rounds.length).toBeGreaterThan(1);
    for (let i = 1; i < run.rounds.length; i += 1) expect(run.rounds[i]!.at - run.rounds[i - 1]!.at).toBe(interval);
    // 확정 사건을 받은 뒤(notification_dedup.created_at) 보낸 시각(notification_delivery.sent_at)까지, 두 채널의 SENT 전부
    expect(result.latencySeconds.length).toBe(result.deliveries.filter((d) => d.status === 'SENT').length);
    const p99 = percentile(result.latencySeconds, 0.99);
    expect(p99, `가상 시간 지연 p99 ${p99}초`).toBeLessThanOrEqual(NT32_LATENCY_TARGET_S);
    // 마지막 도착 뒤 예매 확정 작업이 0이 된 바퀴가 5분 안이다
    expect(run.drainedAt, '마지막 도착 뒤 10분 안에 작업이 비지 않았다').toBeDefined();
    expect(run.drainedAt! - run.lastArrivalAt).toBeLessThanOrEqual(NT32_LATENCY_TARGET_S * SECOND);
    // 다 비운 뒤 빈 바퀴를 한 번 더 돌렸다(무대가 그 뒤에 멈춘다). 그 뒤 백로그 게이지는 파드마다 0이다(비면 0을 낸다, 값을 매기는 시점은 구현 몫, RV-02)
    expect(run.rounds.at(-1)!.at).toBeGreaterThan(run.drainedAt!);
    expect(run.rounds.at(-1)!.jobsLeft).toBe(0);
    for (const p of stage.pods) {
      const rows = (await p.registry.getMetricsAsJSON()).find((m) => m.name === 'delivery_job_due_backlog')?.values ?? [];
      const booking = rows.filter((v) => v.labels.kind === 'BOOKING_CONFIRMED');
      expect(booking.map((v) => Number(v.value)), `${p.name} delivery_job_due_backlog{kind="BOOKING_CONFIRMED"}`).toEqual([0]);
    }
  });

  test('N-T32 ⑲ 비용 집계가 원장과 맞고 예산 100%에서는 문자 대체만 멈추고 이메일은 계속 간다', () => {
    // 원장 비용(DrizzleNotifyUsageLedger) = 원장 SENT 채널별 수 × 정본 단가 = 파드 지표 notify_cost_krw_total 합
    const canon = canonCostKrw(result.deliveries, KRW_PER_USD);
    expect(result.ledgerCostKrw).toBeCloseTo(canon, 6);
    const metricCost = result.metrics('notify_cost_krw_total').reduce((s, m) => s + m.value, 0);
    expect(metricCost).toBeCloseTo(result.ledgerCostKrw, 6);
    expect(result.ledgerCostKrw).toBeGreaterThan(stage.cfg.monthlyBudgetKrw);

    // 두 파드의 예산 가드가 100%를 본 시각 가운데 늦은 쪽(이 뒤로는 어느 파드도 대체를 허락하지 않는다)
    const crossed = stage.pods.map((p) => p.ratios.find((r) => r.ratio !== undefined && r.ratio >= 1)?.at);
    expect(crossed.every((t) => t !== undefined), '예산 가드가 100%를 보지 못했다').toBe(true);
    const tAll = Math.max(...(crossed as number[]));
    expect(tAll).toBeLessThan(run.lastArrivalAt);
    const messages = stage.solapi.sim.messages as { messageId: string; to: string; receivedAt: string; kakaoOptions?: { disableSms?: boolean } }[];
    const allowFallback = (m: (typeof messages)[number]) => m.kakaoOptions?.disableSms === false;
    // 그 전에는 대체를 허락한 요청이 있었고, 그 뒤로는 하나도 없다
    expect(messages.filter((m) => Date.parse(m.receivedAt) <= tAll && allowFallback(m)).length).toBeGreaterThan(0);
    expect(messages.filter((m) => Date.parse(m.receivedAt) > tAll && allowFallback(m)).map((m) => m.messageId)).toEqual([]);
    expect(result.deliveries.filter((d) => d.requested_channel === 'ALIMTALK' && d.channel !== 'ALIMTALK' && sentAtMs(d) > tAll)).toEqual([]);
    // 이메일(예매 확인서)은 그 뒤에도 계속 간다
    expect(result.deliveries.filter((d) => d.requested_channel === 'EMAIL' && d.status === 'SENT' && sentAtMs(d) > tAll).length).toBeGreaterThan(0);
    // 예산 게이지는 파드마다 1 이상이다
    const ratios = result.metrics('notify_budget_ratio').map((m) => m.value);
    expect(ratios).toHaveLength(stage.pods.length);
    for (const r of ratios) expect(r).toBeGreaterThanOrEqual(1);
  });

  test('N-T32 ⑳ 지표 라벨에 주입한 이메일·전화번호·주문 ID·계정 ID가 없고 로그에 이메일·전화번호가 없다', () => {
    const emails = new Set(stage.bookings.map((b) => b.email));
    const phones = new Set(stage.bookings.flatMap((b) => [b.phoneE164, `0${b.phoneE164.slice(3)}`]));
    const ids = new Set(stage.bookings.flatMap((b) => [b.orderId.toLowerCase(), b.accountId.toLowerCase()]));
    // 지표(라벨·값 글 전체): 계정·주문·주소·전화번호 없음(notify §11 머리글, N-T32)
    expect(result.metricsText.length).toBeGreaterThan(0);
    const m = piiTokens(result.metricsText);
    expect([...m.emails].filter((e) => emails.has(e))).toEqual([]);
    expect([...m.phones].filter((p) => phones.has(p))).toEqual([]);
    expect([...m.uuids].filter((u) => ids.has(u))).toEqual([]);
    // 로그: 이메일 주소·전화번호 없음(notify §12 '로그'. 계정 ID는 남겨도 된다)
    expect(stage.logs.length).toBeGreaterThan(0);
    const l = piiTokens(stage.logs.join('\n'));
    expect([...l.emails].filter((e) => emails.has(e))).toEqual([]);
    expect([...l.phones].filter((p) => phones.has(p))).toEqual([]);
  });
});
