// 연구 갈래 실버 원천의 환경 조립(ADR-0526). 하나라도 빠지면 닫힌 대역이라 내보내기가 FAILED로 끝난다.
// 조사 저장소 비밀번호가 같은 파드에 있으면 local·ci 밖에서는 열지 않는다(docs/infra.md §9 '한 파드가 두 저장소의 자격을 함께 갖지 않는다').
// 경고에는 이유만 쓰고 주소·비밀번호는 쓰지 않는다.
import type { ResearchSchedule, ResearchSilverSource } from '../domain/ports.js';
import { ClickHouseResearchSilverSource, RESEARCH_CLICKHOUSE_READER } from './clickhouse-silver.js';
import { FileResearchSeatLayouts } from './seat-layout-file.js';
import { UnavailableResearchSilverSource } from './unavailable-silver.js';

const has = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';

export function researchSilverFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  o: { schedule: ResearchSchedule; onError?: (code: string) => void },
): { silver: ResearchSilverSource; warnings: string[] } {
  const closed = (reason: string) => ({ silver: new UnavailableResearchSilverSource(), warnings: [reason] });
  const { PEAKET_RESEARCH_CLICKHOUSE_URL: url, PEAKET_RESEARCH_CLICKHOUSE_PASSWORD: password, PEAKET_SEATMAP_DIR: dir } = env;
  if (!has(url)) return closed('research-clickhouse-url-missing');
  if (!has(password)) return closed('research-clickhouse-password-missing');
  if (!has(dir)) return closed('research-seatmap-dir-missing');
  if (!['local', 'ci'].includes(env.PEAKET_ENV ?? 'local') && has(env.PEAKET_INV_READER_PASSWORD)) return closed('research-and-investigation-credentials-in-one-pod');
  try {
    return {
      silver: new ClickHouseResearchSilverSource({
        baseUrl: url,
        user: has(env.PEAKET_RESEARCH_CLICKHOUSE_USER) ? env.PEAKET_RESEARCH_CLICKHOUSE_USER : RESEARCH_CLICKHOUSE_READER,
        password,
        schedule: o.schedule,
        layouts: new FileResearchSeatLayouts(dir),
        ...(o.onError ? { onError: o.onError } : {}),
      }),
      warnings: [],
    };
  } catch {
    return closed('research-clickhouse-url-invalid');
  }
}
