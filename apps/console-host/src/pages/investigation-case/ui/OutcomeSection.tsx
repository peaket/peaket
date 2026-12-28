// SCR-071 끝난 사건(정상 종료·이의 인정)의 결과. 소명·조치 자리 대신 이 칸 하나만 둔다(d5 §7.19).
import { Widget } from '@peaket/ds/Widget';
import { kstDateTime } from '@/shared/lib/kst';
import type { CaseDetail } from '../model/investigation-case';

const LABELS: Readonly<Record<string, string>> = { HUMAN: '사람', BOT: '봇', NONE: '판단 못 함' };

function outcomeText(detail: CaseDetail): string {
  if (detail.status === 'REVERSED') return '모든 계정의 이의가 인정되어 조치를 되돌렸습니다. 취소한 표는 우선 구매나 보상으로 되돌립니다';
  const reason = detail.events.findLast((e) => e.kind === 'CLEARED')?.detail?.reason;
  if (reason === 'ALL_APPEALS_ACCEPTED') return '모든 계정의 소명이 인정되어 정상 종료했습니다. 양도 잠금을 모두 풀었습니다';
  if (reason === 'ALL_MEMBERS_REMOVED') return '모든 계정을 묶음에서 빼서 정상 종료했습니다. 양도 잠금을 모두 풀었습니다';
  return '근거가 없어 정상 종료했습니다. 양도 잠금을 모두 풀었습니다';
}

export function OutcomeSection({ detail }: { detail: CaseDetail }) {
  return (
    <Widget title={detail.status === 'REVERSED' ? '이의 인정' : '정상 종료'}>
      <p className="t-sm">{outcomeText(detail)}</p>
      <dl className="kv">
        <dt>정답 라벨</dt>
        <dd><span className="badge badge-success">{LABELS[detail.outcomeLabel ?? 'NONE'] ?? '확인 필요'}</span></dd>
        <dt>끝난 때</dt>
        <dd>{kstDateTime(detail.closedAt)}</dd>
      </dl>
    </Widget>
  );
}
