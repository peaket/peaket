// 파트너 리포트 두 경로의 오류 옮기기. 오류 목록에 'forbidden'이 없어 다른 파트너 회차는 이름 없는 403(about:blank)이다.
import { ForbiddenException } from '@nestjs/common';
import { ProblemError } from '@peaket/platform';
import { PartnerReportProblem } from '../domain/ports.js';

export function rejectPartnerReport(e: unknown): never {
  if (e instanceof PartnerReportProblem) {
    if (e.type === 'forbidden') throw new ForbiddenException();
    throw new ProblemError({
      type: e.type,
      status: e.status,
      title: e.message,
      ...(e.retryAfterSeconds !== undefined ? { retryAfterSeconds: e.retryAfterSeconds } : {}),
    });
  }
  throw e;
}
