// 재인증 확인기가 없는 조립(시험·local)의 닫힌 기본값. 승인은 언제나 403 reauth-required다.
import { ProblemError } from '@peaket/platform';
import type { NoticeTemplateAudit, NoticeTemplateReauth } from '../domain/ports.js';

export class UnavailableNoticeReauth implements NoticeTemplateReauth {
  async verify(): Promise<{ accountId: string; factors: readonly string[] }> {
    throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
  }
}

export class NoopNoticeTemplateAudit implements NoticeTemplateAudit {
  async record(): Promise<void> {
    // 감사 체인이 없는 시험 조립에서는 아무것도 남기지 않는다. 운영 조립은 AuditChain을 넘긴다.
  }
}
