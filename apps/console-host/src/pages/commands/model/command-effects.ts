// 명령 4·5의 효과 줄(control-tower §3 '명령 4·5 효과 줄', C-T33, ADR-0678 결정 2). 값과 경고 기준은 서버가 정하고(openapi CommandEffect), 여기서는 글로 바꾼다.
import type { CommandEffect, CommandEffectMeasurement } from '@peaket/api-client/model';

/** 건 뒤 이만큼 동안 효과를 보인다(서버와 같은 10분 [가정]) */
const EFFECT_WINDOW_MS = 10 * 60_000;
/** 보이는 동안 다시 읽는 간격 */
export const EFFECT_REFRESH_MS = 30_000;

const EFFECT_NAMES: Record<string, string> = { BLOCK_ASN_IP: '대역 차단', BOT_LEVEL: '봇 판정 강도' };

/** 상세에서 효과 줄이 읽는 칸 */
export interface EffectSource {
  type?: string;
  state?: string;
  ackedAt?: string | null;
  effect?: CommandEffect | null;
}

/** 효과를 지켜볼 때인가: 명령 4·5가 걸려 있고 건 지 10분이 지나지 않았다 */
export function isWatchingEffect(detail: EffectSource | null, nowMs: number): boolean {
  if (!detail?.ackedAt || detail.state !== 'ACKED' || !(detail.type && detail.type in EFFECT_NAMES)) return false;
  return nowMs - Date.parse(detail.ackedAt) <= EFFECT_WINDOW_MS;
}

/** 효과를 볼 수 있는 명령의 목록 줄인가. 건 때가 목록에 없으면 상세를 읽어 가린다 */
export const mayHaveEffect = (row: { type: string; state: string; executedAt?: string }, nowMs: number): boolean =>
  row.state === 'ACKED' && row.type in EFFECT_NAMES && (row.executedAt === undefined || nowMs - Date.parse(row.executedAt) <= EFFECT_WINDOW_MS);

export interface EffectLine {
  label: string;
  before: string;
  after: string;
}

const percent = (v: number | null): string => (v === null ? '아직 없음' : `${(v * 100).toFixed(1)}%`);
const count = (v: number | null): string => (v === null ? '모름' : `${v}건`);

const ROWS: { label: string; of: (m: CommandEffectMeasurement) => string }[] = [
  { label: '추가 검증으로 보낸 비율', of: (m) => percent(m.blockedRatio) },
  { label: '추가 검증 통과율', of: (m) => percent(m.passRate) },
  { label: '이의 제기', of: (m) => count(m.objections) },
];

export const effectLines = ({ before, after }: CommandEffect): EffectLine[] => ROWS.map(({ label, of }) => ({ label, before: of(before), after: of(after) }));
export const effectName = (type: string | undefined): string => EFFECT_NAMES[type ?? ''] ?? '명령';
