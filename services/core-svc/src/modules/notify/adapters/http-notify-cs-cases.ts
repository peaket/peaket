// F-06-9 T2(연결): 알림 미도달 CS 건을 ops-svc 내부 HTTP로 여는 sink(notify §4.10.1, ADR-0389).
// POST /internal/v1/cs-cases 본문 { eventKey, kind: NOTIFICATION_UNDELIVERED, sourceId: 원래 deliveryId, category: 까닭, createdAt, detail }.
// 내부 토큰과 2초 [가정] 상한을 쓴다. 5xx·시간 초과·연결 실패는 한 번 더 보내고, 그래도 닿지 않으면 웹훅이 503으로 재전송을 받게 던진다.
// 4xx·accepted:false는 다시 보내도 같으므로 즉시 던진다. 원문 이메일·전화번호·주문 ID·본문은 싣지 않는다.
import { createExternalHttpClient, type ExternalHttpClient } from '@peaket/platform';
import { NotifyCsCaseUnavailable, type NotifyCsCaseInput, type NotifyCsCaseSink } from '../domain/fan-notify-ports.js';

export const NOTIFY_CS_CASE_TIMEOUT_MS = 2_000;
const DEFAULT_ATTEMPTS = 2;
const RETRY_DELAY_MS = 100;

const EVENT_KEY_PREFIX = 'notify-undelivered:';

/** 같은 배송은 같은 사건 키다(ops `cs_case_request.event_key`가 중복 건을 막는다) */
export const notifyCsCaseEventKey = (deliveryId: string): string => `${EVENT_KEY_PREFIX}${deliveryId}`;

/** CS 담당자가 읽는 짧은 안내. 배송·사유만 있고 개인정보는 없다 */
const DETAIL: Readonly<Record<NotifyCsCaseInput['reason'], string>> = {
  BOUNCED: '예매 확정 알림 이메일이 영구 반송되었습니다. 같은 주소로 자동 재발송하지 않고, 팬에게 다른 채널로 확인 안내를 보낸 뒤 새 주소를 받습니다.',
  COMPLAINED: '예매 확정 알림 이메일이 스팸으로 신고되었습니다. 같은 주소로 자동 재발송하지 않고, 팬에게 다른 채널로 확인 안내를 보냅니다.',
  DEAD: '예매 확정 알림 이메일이 다시 보내기 한도를 넘겨 끝내 닿지 않았습니다. 팬에게 다른 채널로 확인 안내를 보내고 새 주소를 받습니다.',
  EXPIRED: '예매 확정 알림 이메일이 보내기 전에 만료되어 끝내 닿지 않았습니다. 팬에게 다른 채널로 확인 안내를 보냅니다.',
};

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const acceptedOf = (text: string): boolean => {
  try {
    const body = JSON.parse(text) as { accepted?: unknown };
    return body.accepted === true;
  } catch {
    return false;
  }
};

export class HttpNotifyCsCaseSink implements NotifyCsCaseSink {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
    private readonly attempts = DEFAULT_ATTEMPTS,
  ) {}

  async open(input: NotifyCsCaseInput): Promise<void> {
    const body = JSON.stringify({
      eventKey: notifyCsCaseEventKey(input.deliveryId),
      kind: 'NOTIFICATION_UNDELIVERED',
      sourceId: input.deliveryId,
      category: input.reason,
      createdAt: input.occurredAt.toISOString(),
      detail: DETAIL[input.reason],
    });
    let lastStatus: number | undefined;
    let retryable = true;
    for (let attempt = 1; attempt <= this.attempts; attempt += 1) {
      let res: Awaited<ReturnType<ExternalHttpClient['request']>>;
      try {
        res = await this.client.request({
          method: 'POST',
          path: '/internal/v1/cs-cases',
          headers: { 'content-type': 'application/json', ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}) },
          body,
          timeoutCapMs: NOTIFY_CS_CASE_TIMEOUT_MS,
        });
      } catch {
        if (attempt < this.attempts) {
          await wait(RETRY_DELAY_MS);
          continue;
        }
        break;
      }
      lastStatus = res.status;
      const text = await res.text().catch(() => '');
      if (res.status >= 200 && res.status <= 299) {
        if (acceptedOf(text)) return;
        // 2xx인데 accepted:false는 이 종류를 받지 않은 것이다. 다시 보내도 같다
        retryable = false;
        break;
      }
      // 4xx는 본문·토큰이 틀린 것이라 다시 보내도 같다. 5xx·429만 한 번 더 본다
      if (res.status < 500 && res.status !== 429) {
        retryable = false;
        break;
      }
      if (attempt < this.attempts) await wait(RETRY_DELAY_MS);
    }
    throw new NotifyCsCaseUnavailable(lastStatus, retryable);
  }
}

/** ops 주소·토큰이 없을 때: 예전처럼 경보 로그만 남긴다(운영에서 CS 건이 조용히 사라지지 않게 warn으로 남긴다) */
export class LogNotifyCsCaseSink implements NotifyCsCaseSink {
  constructor(private readonly log: (line: Record<string, unknown>) => void = (line) => console.log(JSON.stringify(line))) {}

  open(input: NotifyCsCaseInput): void {
    this.log({
      level: 'warn',
      kind: 'notify-cs-case-open',
      caseKind: 'NOTIFICATION_UNDELIVERED',
      deliveryId: input.deliveryId,
      reason: input.reason,
      provider: input.provider,
      resultCode: input.resultCode,
      occurredAt: input.occurredAt.toISOString(),
    });
  }
}

export interface NotifyCsCaseSinkOptions {
  readonly log?: (line: Record<string, unknown>) => void;
}

/**
 * `PEAKET_OPS_HTTP_URL`과 `PEAKET_INTERNAL_TOKEN`이 둘 다 있을 때만 ops-svc로 보낸다.
 * 하나라도 없으면 기존 로그 sink로 닫는다(서비스 시작은 막지 않는다). 실제 ops-svc 배포 값은 F-06-9 남은 T4·소유자 몫이다.
 */
export function notifyCsCaseSinkFromEnv(env: Record<string, string | undefined>, o: NotifyCsCaseSinkOptions = {}): NotifyCsCaseSink {
  const url = env.PEAKET_OPS_HTTP_URL?.trim();
  const token = env.PEAKET_INTERNAL_TOKEN?.trim();
  const log = o.log ?? ((line: Record<string, unknown>) => console.log(JSON.stringify(line)));
  if (!url || !token) {
    if (url && !token) {
      log({ level: 'warn', kind: 'notify-cs-case-wiring', msg: 'PEAKET_OPS_HTTP_URL은 있는데 PEAKET_INTERNAL_TOKEN이 없어 알림 미도달 CS 건은 경보 로그만 남긴다' });
    }
    return new LogNotifyCsCaseSink(log);
  }
  return new HttpNotifyCsCaseSink(createExternalHttpClient({ provider: 'ops-svc', baseUrl: url, timeoutCapMs: NOTIFY_CS_CASE_TIMEOUT_MS }), token);
}
