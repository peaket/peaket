// SCR-030 위 줄: 운영자가 정한 동시 예매 인원을 새 소진 경보로 시스템이 줄였다(d5 §7.3, POL-021 C-2, ADR-0062).
import { useQuery } from '@tanstack/react-query';
import { useLiveHost } from '@/shared/model/live-host';
import { commandParamsQuery } from '../model/active-commands-query';
import { cutTargetCandidateOf } from '../model/applied-commands';
import type { CommandRow } from '../model/commands';

const people = (n: number): string => `${n.toLocaleString('ko-KR')}명`;

export interface TargetCutStripProps {
  rows: readonly CommandRow[];
  canReadDetail: boolean;
  /** 목표를 다시 정하는 작성 판을 연다. 낼 수 없으면 null */
  onSetTarget: (() => void) | null;
}

export function TargetCutStrip({ rows, canReadDetail, onSetTarget }: TargetCutStripProps) {
  const control = useLiveHost((s) => s.control);
  const last = control.kind === 'raise-stopped' ? control.lastDecrease : undefined;
  const cut = last?.reason?.startsWith('budget_') ? last : undefined;
  const candidate = canReadDetail && cut ? cutTargetCandidateOf(rows, control) : null;
  const { data } = useQuery({ ...commandParamsQuery(candidate?.commandId ?? ''), enabled: candidate !== null });
  const target = (data?.params as { target?: unknown } | undefined)?.target;
  // 경보가 이어서 두 번 울리면 마지막 기록은 이미 줄어든 인원에서 시작한다. 정한 인원보다 많은 데서 줄인 것은 다른 감축이다
  if (!candidate || cut?.from === undefined || cut.to === undefined || typeof target !== 'number' || cut.from > target) return null;
  return (
    <section className="banner banner-warning" role="status" aria-label="정한 인원이 줄었음">
      <i className="ic ic-alert" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">
          운영자가 정한 동시 예매 인원을 새 소진 경보로 줄였습니다({people(target)} → {people(cut.to)})
        </span>
        다시 정하려면 [동시 예매 인원] 명령을 쓰세요. 이런 감축까지 멈추려면 [자동화 정지]를 씁니다.
      </div>
      {onSetTarget ? (
        <button className="btn btn-outline btn-sm" type="button" onClick={onSetTarget}>
          인원 다시 정하기
        </button>
      ) : null}
    </section>
  );
}
