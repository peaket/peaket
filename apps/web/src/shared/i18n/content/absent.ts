// 공연·굿즈처럼 서버가 주는 글의 번역(없음). 서버 계약에 번역 칸이 없어 운영 화면은 그런 글을 원문 그대로 보인다(ADR-0461).
// 시연(pnpm --filter @peaket/web demo)만 next.config.ts가 이 파일 대신 scripts/mock-api/demo-phrases/index.ts를 쓴다.
import type { Phrases } from '../phrase';

export const loadContentPhrases = async (_locale: 'en' | 'ja' | 'zh'): Promise<Phrases> => ({});
