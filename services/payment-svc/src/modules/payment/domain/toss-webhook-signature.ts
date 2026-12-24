// 토스 웹훅 서명(결제·지급대행 공통, docs/features/payment.md §5, docs/features/settlement.md §8 웹훅 행).
import { createHmac, timingSafeEqual } from 'node:crypto';

/** 토스 보안 키의 모양. 웹훅 서명은 hex를 풀지 않고 이 글의 UTF-8 바이트를 키로 쓰므로 대소문자를 바꾸면 안 된다 */
export const TOSS_SECURITY_KEY = /^[0-9a-fA-F]{64}$/;

/**
 * 서명 머리(`v1:` 뒤 base64, 키 교체 중이면 여럿)가 보안 키 가운데 하나로 만든 것인가. 원문은 `{본문}:{전송 시각}`이다.
 * @param secrets 받은 글 그대로의 보안 키(지금·옛 키)
 */
export function tossWebhookSignatureMatches(q: { readonly signature: string; readonly secrets: readonly string[]; readonly body: string; readonly transmissionTime: string }): boolean {
  const provided = q.signature
    .split(/[\s,]+/)
    .map((part) => Buffer.from(part.replace(/^v1:/, '')))
    .filter((part) => part.length > 0);
  let matched = false;
  for (const secret of q.secrets) {
    const expected = Buffer.from(createHmac('sha256', secret).update(`${q.body}:${q.transmissionTime}`).digest('base64'));
    for (const candidate of provided) if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) matched = true;
  }
  return matched;
}
