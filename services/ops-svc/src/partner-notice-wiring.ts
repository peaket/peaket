// 파트너 긴급 공지의 시작 조립(ADR-0518 결정 1). main.ts가 부르고, 시험이 시작 조립을 따로 띄워 본다(architecture §8.6 '자주 놓친 결함').
// PEAKET_CORE_HTTP_URL이 있으면 공지를 core-svc로 넘기는 부품을 만든다. 없으면(local·ci만, requireCoreEventStatusUrl) 빈 묶음이고 공지는 '보내는 중'으로 남는다.
import { createExternalHttpClient } from '@peaket/platform';
import { HttpCorePartnerNotices, PARTNER_NOTICE_TIMEOUT_MS } from './adapters/http-core-partner-notices.js';
import type { PartnerNoticeSender } from './modules/partner-notices/index.js';

/** 공지를 넘기는 고리의 간격 5초 [가정] */
export const PARTNER_NOTICE_ROUND_MS = 5_000;

export function partnerNoticeDepsFromEnv(i: { readonly env: Readonly<Record<string, string | undefined>>; readonly internalToken?: string }): { readonly sender?: PartnerNoticeSender } {
  const coreUrl = i.env.PEAKET_CORE_HTTP_URL;
  if (coreUrl === undefined || coreUrl.trim() === '') return {};
  return { sender: new HttpCorePartnerNotices(createExternalHttpClient({ provider: 'core-svc', baseUrl: coreUrl, timeoutCapMs: PARTNER_NOTICE_TIMEOUT_MS }), i.internalToken) };
}
