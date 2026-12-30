// 2단계 회차·입장 정책(실제 입력, ADR-0245). 가격 등급은 좌석맵과 함께 HOT-210~240이 잇는다.
import { blankRound, ROUND_MAX, type RoundDraft } from '../../model/form';
import { FieldMessage, roundFieldId, roundHeadId, type StepProps } from './fields';
import { LobbyMinutesField } from './LobbyMinutesField';
import { RoundTimeFields } from './RoundTimeFields';
import { VirtualAccountField } from './VirtualAccountField';

export function LiveStepRounds({ draft, update, errorOf }: StepProps) {
  const rounds = draft.rounds;
  const setRound = (index: number, patch: Partial<RoundDraft>, name: keyof RoundDraft) =>
    update({ rounds: rounds.map((r, i) => (i === index ? { ...r, ...patch } : r)) }, `rounds.${index}.${name}`);
  const roundsError = errorOf('rounds');

  return (
    <div className="grid items-start gap-5 lg:grid-cols-12 xl:grid-cols-3 xl:gap-6">
      <section className="card pad-lg col lg:col-span-8 xl:col-span-2" style={{ gap: 16 }} aria-labelledby="x-h-round">
        <div className="section-title">
          <h2 id="x-h-round">회차와 오픈 시각</h2>
          <button
            className="btn btn-outline btn-sm"
            id="r-add"
            type="button"
            aria-describedby="x-round-add-h"
            disabled={rounds.length >= ROUND_MAX}
            onClick={() => update({ rounds: [...rounds, blankRound(crypto.randomUUID())] }, 'rounds')}
          >
            <i className="ic ic-plus" aria-hidden="true" />
            회차 더하기
          </button>
        </div>
        <p className="hint" id="x-round-add-h">
          같은 공연장·배치본으로 더합니다. 시각은 모두 한국 시각(KST)입니다. 공연 시작을 넣으면 비어 있는 종료 예정은 러닝타임으로, 입장 시작은 60분 전으로 채웁니다
        </p>
        <p className="hint">
          오픈 시각은 다른 공연과 5분 이상 떨어져야 하고 수요일 03:00~06:30에는 오픈할 수 없습니다. 대형 공연끼리의 30분 간격은 판매 승인에서 규모를 정할 때 검사합니다.
        </p>
        <FieldMessage id="r-add" error={roundsError} />

        {rounds.map((r, i) => {
          const no = i + 1;
          const headError = errorOf(`rounds.${i}`);
          return (
            <div key={r.key} className="col" role="group" aria-labelledby={roundHeadId(i)} style={{ gap: 14, padding: 16, border: '1px solid var(--border)', borderRadius: 'var(--r-lg)' }}>
              <div className="row between">
                <strong className="t-md" id={roundHeadId(i)} tabIndex={-1} aria-describedby={headError ? `${roundHeadId(i)}-e` : undefined} style={{ outline: 'none' }}>
                  {no}회차
                </strong>
                <button
                  className="icon-btn"
                  type="button"
                  aria-label={`${no}회차 빼기`}
                  disabled={rounds.length === 1}
                  onClick={() => {
                    update({ rounds: rounds.filter((_, n) => n !== i) }, 'rounds.*');
                    document.getElementById('r-add')?.focus();
                  }}
                >
                  <i className="ic ic-trash" aria-hidden="true" />
                </button>
              </div>
              <FieldMessage id={roundHeadId(i)} error={headError} />
              <RoundTimeFields
                idOf={(field) => roundFieldId(i, field)}
                times={r}
                errorOf={(field) => errorOf(`rounds.${i}.${field}`)}
                onChange={(field, value) => setRound(i, { [field]: value }, field)}
              />
              <div className="grid grid-cols-2 items-start gap-x-4 gap-y-[14px]">
                <LobbyMinutesField id={roundFieldId(i, 'lobbyMinutes')} value={r.lobbyMinutes} error={errorOf(`rounds.${i}.lobbyMinutes`)} onChange={(lobbyMinutes) => setRound(i, { lobbyMinutes }, 'lobbyMinutes')} />
                <div className="field">
                  <span className="label" aria-hidden="true">
                    재입장
                  </span>
                  <label className="check-row" style={{ alignItems: 'center', minHeight: 40, fontSize: 14 }}>
                    <input className="sw" type="checkbox" role="switch" aria-describedby={`r-${i}-re-h`} checked={r.reentryAllowed} onChange={(e) => setRound(i, { reentryAllowed: e.target.checked }, 'reentryAllowed')} />
                    재입장 허용
                  </label>
                  <span className="hint" id={`r-${i}-re-h`}>
                    {r.reentryAllowed ? '허용 · 판매 조건으로 공연 상세에 공시합니다' : '불허(기본) · 판매 조건으로 공연 상세에 공시합니다'}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </section>

      <div className="col gap-5 lg:col-span-4 xl:col-span-1">
        <section className="card pad-lg col" style={{ gap: 12 }} aria-labelledby="x-h-tier">
          <div className="section-title">
            <h2 id="x-h-tier">가격 등급</h2>
          </div>
          <p className="t-sm muted">가격 등급은 다음 단계에서 좌석맵과 함께 정합니다. 공연을 등록한 뒤에 정해도 됩니다.</p>
        </section>
        <section className="card pad-lg col" style={{ gap: 12 }} aria-labelledby="x-h-pay">
          <div className="section-title">
            <h2 id="x-h-pay">결제 수단</h2>
          </div>
          <VirtualAccountField id="x-va" checked={draft.virtualAccountAllowed} onChange={(virtualAccountAllowed) => update({ virtualAccountAllowed }, 'virtualAccountAllowed')} />
          <p className="hint">모든 회차에 함께 적용됩니다. 회차마다 다르게 하려면 등록한 뒤 등록 정보에서 바꿉니다.</p>
        </section>
      </div>
    </div>
  );
}
