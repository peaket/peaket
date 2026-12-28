// SCR-070 외부 게시물 등록 칸: 주소·시각·출처·좌석과 등록 전 확인.
import { useId } from 'react';
import { POST_CHECKS } from '@/entities/fraud-case';
import { toKstInput } from '@/shared/lib/kst-input';
import type { ExternalPostForm } from '../model/use-external-post-form';

export type PostFieldsProps = Pick<ExternalPostForm, 'draft' | 'edit'>;

export function PostFields({ draft, edit }: PostFieldsProps) {
  const id = useId();
  return (
    <>
      <div className="field">
        <label className="label" htmlFor={`${id}-url`}>게시물 주소(필수)</label>
        <input className="input" id={`${id}-url`} type="url" inputMode="url" placeholder="https://" autoComplete="off" aria-describedby={`${id}-url-h`} value={draft.url} onChange={(e) => edit({ url: e.target.value })} />
        <span className="hint" id={`${id}-url-h`}>http·https 주소만 받습니다</span>
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-at`}>수집 시각(필수, KST)</label>
        <div className="row" style={{ gap: 6 }}>
          <input className="input grow" id={`${id}-at`} type="datetime-local" value={draft.capturedAt} onChange={(e) => edit({ capturedAt: e.target.value })} />
          <button className="btn btn-outline btn-sm" type="button" onClick={() => edit({ capturedAt: toKstInput(new Date().toISOString()) })}>지금</button>
        </div>
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-posted`}>게시 시각(KST)</label>
        <input className="input" id={`${id}-posted`} type="datetime-local" aria-describedby={`${id}-posted-h`} value={draft.postedAt} onChange={(e) => edit({ postedAt: e.target.value })} />
        <span className="hint" id={`${id}-posted-h`}>게시물에 보일 때만 적습니다</span>
      </div>
      <fieldset className="col plain-fieldset" style={{ gap: 6 }}>
        <legend className="label">출처</legend>
        <label className="check-row t-sm">
          <input className="rd" type="radio" name={`${id}-src`} checked={draft.source === 'REPORT'} onChange={() => edit({ source: 'REPORT' })} />
          신고(CS 처리함 건)
        </label>
        {draft.source === 'REPORT' ? (
          <div className="field">
            <input className="input input-sm" aria-label="신고가 접수된 CS 처리함 건" aria-describedby={`${id}-rep-h`} placeholder="건 번호나 그 건의 화면 주소" autoComplete="off" value={draft.report} onChange={(e) => edit({ report: e.target.value })} />
            <span className="hint" id={`${id}-rep-h`}>CS 처리함에서 그 건을 열고 주소를 붙여 넣으면 됩니다. 문의 유형이 &apos;외부 되팔이 게시물 신고&apos;인 건만 받고, 신고한 분의 정보는 넣지 않습니다</span>
          </div>
        ) : null}
        <label className="check-row t-sm">
          <input className="rd" type="radio" name={`${id}-src`} checked={draft.source === 'MANUAL'} onChange={() => edit({ source: 'MANUAL' })} />
          직접 찾음
        </label>
      </fieldset>
      <label className="field">
        <span className="label">게시물이 말하는 좌석</span>
        <textarea className="textarea" maxLength={500} placeholder="적힌 그대로 옮겨 적습니다" value={draft.claimedSeats} onChange={(e) => edit({ claimedSeats: e.target.value })} />
      </label>
    </>
  );
}

export type PostChecksProps = PostFieldsProps;

export function PostChecks({ draft, edit }: PostChecksProps) {
  return (
    <fieldset className="col plain-fieldset" style={{ gap: 6 }}>
      <legend className="label">등록 전 확인(모두 체크)</legend>
      {POST_CHECKS.map((text, i) => (
        <label key={text} className="check-row t-sm">
          <input className="cb" type="checkbox" checked={draft.checks[i] ?? false} onChange={(e) => edit({ checks: draft.checks.map((c, j) => (j === i ? e.target.checked : c)) })} />
          {text}
        </label>
      ))}
    </fieldset>
  );
}
