// 온세일 예산(허용한 실패)을 다 쓴 여정과, 그 여정에서 명령 6으로 켤 수 있는 모드(C-T52, POL-029 완화 한계 표, ADR-0678 결정 1).
// 시스템이 스스로 하는 완화(좌석 저장소 장애 조치 등)는 넣지 않는다(d5 §7.2). 저절로 켜는 것은 없다.
import { journeyLabel } from '@/shared/config/journeys';
import type { BudgetJourney } from '../ui/live/BudgetWidget';

export interface DegradedOption {
  /** 명령 작성 판의 명령 이름(composeCommandHref) */
  command: string;
  name: string;
  effect: string;
}

const PG_FALLBACK: DegradedOption = { command: 'PG_FALLBACK', name: '대체 결제사 전환', effect: '새 결제를 대체 결제사로 보냅니다. 회차에 대체 결제사가 지정돼 있어야 합니다.' };
const OPTIONS: Record<string, readonly DegradedOption[]> = {
  queue_entry: [{ command: 'ENTRY_DEGRADED', name: '몰릴 때 순번 나눠 주기', effect: '도착한 시각만 먼저 적고 순번은 나눠서 줍니다. 순번이 늦게 보입니다.' }],
  queue_state: [
    { command: 'STATE_DEGRADED', name: '대기 상태 확인 늦추기', effect: '대기 화면이 순번을 확인하는 간격을 두 배로 늘립니다.' },
    { command: 'STATE_MIRROR_FIXED', name: '대기 상태를 사본으로 보이기', effect: '대기 화면이 서버 대신 사본 파일을 봅니다.' },
  ],
  payment_accept: [PG_FALLBACK],
  payment_confirm: [PG_FALLBACK],
};

export interface ExhaustedJourney {
  journey: string;
  label: string;
  used: number;
  allowed: number;
  options: readonly DegradedOption[];
}

/** 허용한 실패를 모두 쓴 여정. 아직 요청이 없어 허용이 0건인 여정은 넣지 않는다 */
export function exhaustedJourneys(journeys: readonly BudgetJourney[]): ExhaustedJourney[] {
  return journeys.flatMap(({ journey, used, allowed }) =>
    used !== null && allowed !== null && allowed > 0 && used >= allowed ? [{ journey, label: journeyLabel(journey), used, allowed, options: OPTIONS[journey] ?? [] }] : [],
  );
}
