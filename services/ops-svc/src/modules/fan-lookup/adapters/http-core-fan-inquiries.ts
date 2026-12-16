// ops-svc → core-svc 팬 문의 내부 HTTP(F-06-5, SCR-066). cs_case에 계정 칸이 없어 문의 ID와 계정을 잇는 데 쓴다.
// 문의 본문·제목은 받지 않는다. 목록은 최대 200건이고, 실패는 던져 문의·건 목록을 503으로 닫는다.
import type { ExternalHttpClient } from '@peaket/platform';

const TIMEOUT_MS = 3_000;

export interface FanInquiryRef {
  readonly inquiryId: string;
  readonly category: string;
  readonly status: string;
  readonly caseId: string | null;
  readonly createdAt: string;
}

export interface FanInquiries {
  list(accountId: string): Promise<readonly FanInquiryRef[]>;
}

export class HttpCoreFanInquiries implements FanInquiries {
  constructor(
    private readonly client: Pick<ExternalHttpClient, 'request'>,
    private readonly internalToken?: string,
  ) {}

  async list(accountId: string): Promise<readonly FanInquiryRef[]> {
    const res = await this.client.request({
      method: 'GET',
      path: '/internal/v1/fans/{accountId}/inquiries',
      params: { accountId },
      ...(this.internalToken ? { headers: { 'x-peaket-internal-token': this.internalToken } } : {}),
      timeoutCapMs: TIMEOUT_MS,
    });
    if (!res.ok) throw new Error(`core-svc fan inquiries ${res.status}`);
    const body = (await res.json().catch(() => undefined)) as { items?: unknown } | undefined;
    const items = Array.isArray(body?.items) ? body.items : [];
    // 모양이 깨진 항목은 빼고 나머지를 쓴다. 한 건 때문에 팬 조회 전체를 503으로 닫지 않으려는 것이다.
    return items.flatMap((raw) => {
      const v = (raw ?? {}) as Record<string, unknown>;
      if (typeof v.inquiryId !== 'string') return [];
      return [
        {
          inquiryId: v.inquiryId,
          category: typeof v.category === 'string' ? v.category : '',
          status: typeof v.status === 'string' ? v.status : '',
          caseId: typeof v.caseId === 'string' ? v.caseId : null,
          createdAt: typeof v.createdAt === 'string' ? v.createdAt : '',
        },
      ];
    });
  }
}
