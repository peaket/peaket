// 매표소 단말기 결제의 조립(ADR-0648, docs/features/payment.md §2.1 '매표소 단말기'). 서비스(start.ts)와 릴레이(relay.ts)가 같은 설정으로 어댑터를 만든다.
// 조회 실행기를 온라인과 따로 둔다. 카드를 기다리는 결제를 2초 [가정]마다 묻고, 단말기 쪽이 멈춰도 온라인 채널의 서킷·호출 상한·결제 확정 소요에는 아무것도 세지 않는다.
// 그래서 단말기 장애가 새 온라인 결제를 멈추지 못하고, 온라인 결제사의 서킷이 열려도 창구의 결제 확인은 이어진다.
import type { OnsiteTerminalConfig } from './config.js';
import {
  createPgHttp,
  type OnsiteGateway,
  type PaymentUnknownSignals,
  PaymentUnknownResolver,
  type PaymentUnknownResolverDeps,
  PgCallGuards,
  SimulatorOnsiteGateway,
  StaticPaymentGateways,
  UNKNOWN_QUERY_CONCURRENCY,
} from './modules/payment/server.js';

/** 단말기 요청·취소가 여는 연결 수 8개 [가정] */
const ONSITE_CONNECTIONS = 8;
/** 잡기 주기 500ms [가정]. 다음 조회가 2초 뒤라 온라인 실행기(100ms)만큼 자주 볼 까닭이 없다 */
const ONSITE_POLL_INTERVAL_MS = 500;

export interface OnsiteAssembly {
  readonly gateway: OnsiteGateway;
  close(): Promise<void>;
}

export function assembleOnsite(config: OnsiteTerminalConfig | undefined): OnsiteAssembly | undefined {
  if (config === undefined) return undefined;
  const http = createPgHttp({ connections: ONSITE_CONNECTIONS });
  const queryHttp = createPgHttp({ connections: UNKNOWN_QUERY_CONCURRENCY });
  return {
    gateway: new SimulatorOnsiteGateway(config.channel, { baseUrl: config.baseUrl, secretKey: config.secretKey, fetch: http.fetch, queryFetch: queryHttp.fetch }),
    close: async () => {
      await Promise.all([http.close(), queryHttp.close()]);
    },
  };
}

/** 온라인 채널의 게이지(파드당 상한, 도는 호출 수)를 덮어쓰지 않게 이 보호기의 지표는 내지 않는다 */
const NO_GUARD_SIGNALS = { throttled: () => undefined, limit: () => undefined, inflight: () => undefined, saturated: () => undefined };

/** 카드를 기다리는 동안의 '아직 처리 중'은 늘 있는 일이라 세지 않는다. 그 밖의 결과는 온라인과 같은 지표에 센다 */
const onsiteSignalsOf = (signals: PaymentUnknownSignals): PaymentUnknownSignals => ({
  outcome: (pg, outcome) => {
    if (outcome !== 'still_processing') signals.outcome(pg, outcome);
  },
  overdue: () => signals.overdue(),
  inFlight: () => undefined,
  writeFailure: () => signals.writeFailure(),
});

/**
 * 단말기 결제의 조회 실행기. 답 → 원장의 규칙(금액 어긋남의 SEV1과 자동 취소 스위치 포함)은 온라인과 같은 것을 쓴다.
 * 결제 확정 소요와 퍼널은 넘기지 않는다: 관객이 카드를 꺼내는 시간이고, 온라인 예매의 단계가 아니다.
 * 1시간 표시는 온라인 실행기가 원장 전체를 보며 함께 한다(다른 결제와 같은 때에 한 번 알린다)
 */
export function onsiteResolver(
  onsite: OnsiteAssembly,
  o: Pick<PaymentUnknownResolverDeps, 'queries' | 'log' | 'signals' | 'clock' | 'mismatchCancels' | 'mismatchReport'> & { readonly podCount: number },
): PaymentUnknownResolver {
  const { podCount, signals, ...rest } = o;
  const gateways = new StaticPaymentGateways([onsite.gateway]);
  const guards = new PgCallGuards({ gateways, podCount, clock: o.clock, signals: NO_GUARD_SIGNALS, log: { throttledFirst: () => undefined } });
  return new PaymentUnknownResolver({ ...rest, signals: onsiteSignalsOf(signals), gateways, guards, pollIntervalMs: ONSITE_POLL_INTERVAL_MS, sweepsOverdue: false });
}
