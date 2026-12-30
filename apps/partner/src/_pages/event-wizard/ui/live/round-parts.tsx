// 등록 정보 고치기의 회차 상자들이 함께 쓰는 조각: 머리와 저장 실패 안내.
import { routes } from '@/shared/config/routes';
import type { EditRoundRow } from '../../model/edit-live';
import type { RoundSaveProblem } from '../../model/edit-rounds';
import { FieldMessage } from './fields';

export const ROUND_BOX_STYLE = { gap: 14, padding: 16, border: '1px solid var(--border)', borderRadius: 'var(--r-lg)' } as const;

export function RoundHead({ id, no, row }: { id: string; no: number; row: EditRoundRow }) {
  return (
    <div className="row between wrap" style={{ gap: 8 }}>
      <strong className="t-md" id={id}>
        {no}회차
      </strong>
      <span className="row wrap" style={{ gap: 6 }}>
        <span className="t-xs muted">
          로비 {row.lobbyText} · 1인 한도 {row.limitText} · 판매율 {row.rateText}
        </span>
        {row.pending ? <span className="badge badge-warning">재승인 대기</span> : null}
        <span className="badge">{row.statusText}</span>
        <span className="badge">{row.saleText}</span>
      </span>
    </div>
  );
}

/** 칸을 짚을 수 없는 실패. 로그인이나 다시 읽기로 이어 간다 */
export function RoundProblem({ id, problem, onReload }: { id: string; problem: RoundSaveProblem; onReload: () => void }) {
  return (
    <div className="row wrap" style={{ gap: 8 }} role="alert">
      <FieldMessage id={id} error={problem.text} />
      {problem.login ? (
        <a className="btn btn-outline btn-sm" href={`${routes.login()}?next=${encodeURIComponent(window.location.pathname)}`}>
          로그인하기
        </a>
      ) : null}
      {problem.reload ? (
        <button className="btn btn-outline btn-sm" type="button" onClick={onReload}>
          다시 불러오기
        </button>
      ) : null}
    </div>
  );
}
