// 분석 도우미를 켜고 끄기, 시범 대상과 확인 담당자(ADR-0714). 총괄 책임자만 본다. 여는 조건은 서버가 보고, 화면은 무엇이 모자란지 알린다.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AnalysisEvaluation, AnalysisSettings, AnalysisSettingsUpdate } from '@peaket/api-client/model';
import { staffNamesQuery } from '@/shared/api/staff-names-query';
import { assistantProblem } from '../model/assistant-text';
import { evaluationFrom } from '../model/evaluation-paste';
import { reload, send, settingsQuery } from '../model/assistant-queries';

const usd = (n: number): string => `${n.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}달러`;
/** 한 달 상한에 가까워졌다고 알리는 몫 [가정](analytics §16) */
const SPEND_WARNING = 0.8;
const isNearLimit = (s: AnalysisSettings): boolean => s.spentUsd >= s.limitUsd * SPEND_WARNING || s.spentSqlUsd >= s.limitSqlUsd * SPEND_WARNING;
const MODES = [
  { key: 'OFF', label: '끄기' },
  { key: 'PILOT', label: '시범' },
  { key: 'GENERAL', label: '정식' },
] as const;

function Checks({ settings: s }: { settings: AnalysisSettings }) {
  const e = s.evaluation;
  const lines: readonly [string, boolean][] = [
    ['지표를 고르는 AI의 접속 키', s.hasRouterKey],
    ['조회 SQL을 쓰는 AI의 접속 키', s.hasSqlKey],
    [e ? `정답 질문: 지표 ${e.metricCorrect}/${e.metricTotal}, 조회 SQL ${e.sqlCorrect}/${e.sqlTotal}, 지어낸 숫자 ${e.inventedNumbers}건` : '정답 질문 결과(아직 없음)', s.canOpen],
    ['시범의 조건(조회 SQL 80% 이상, 경계 시험 통과)', s.canPilot],
    [`정식의 조건(조회 SQL 90% 이상, 확인한 답 50개의 90% 이상): 지금 ${s.reviewedCorrect}/${s.reviewed}`, s.canGeneral],
  ];
  return (
    <ul className="assistant-list t-sm">
      {lines.map(([text, isMet]) => (
        <li key={text} className="row between" style={{ gap: 8 }}>
          <span>{text}</span>
          <span className={`badge ${isMet ? 'badge-success' : 'badge-outline'}`}>{isMet ? '채움' : '모자람'}</span>
        </li>
      ))}
    </ul>
  );
}

function People({ title, hint, chosen, names, onChange }: { title: string; hint: string; chosen: readonly string[]; names: ReadonlyMap<string, string>; onChange(ids: string[]): void }) {
  return (
    <fieldset className="col" style={{ gap: 6 }}>
      <legend className="t-sm fw-b">{title}</legend>
      <span className="t-xs muted">{hint}</span>
      {[...names].map(([id, name]) => (
        <label key={id} className="row t-sm" style={{ gap: 8 }}>
          <input className="cb" type="checkbox" checked={chosen.includes(id)} onChange={(e) => onChange(e.target.checked ? [...chosen, id] : chosen.filter((c) => c !== id))} />
          {name || '이름 없음'}
        </label>
      ))}
    </fieldset>
  );
}

function EvaluationPaste({ onSave }: { onSave(evaluation: AnalysisEvaluation): void }) {
  const [text, setText] = useState('');
  const evaluation = evaluationFrom(text);
  return (
    <label className="field">
      <span className="label">정답 질문 결과 붙여 넣기</span>
      <textarea className="textarea" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      <span className="hint">{text && !evaluation ? '결과의 모양이 아닙니다. 채점 도구가 낸 마지막 묶음을 그대로 붙여 넣어 주세요' : '채점 도구가 낸 결과를 그대로 붙여 넣습니다'}</span>
      <button className="btn btn-outline btn-sm" type="button" disabled={!evaluation} style={{ alignSelf: 'start' }} onClick={() => evaluation && onSave(evaluation)}>결과 저장</button>
    </label>
  );
}

function Form({ settings: s }: { settings: AnalysisSettings }) {
  const client = useQueryClient();
  const { data: staff } = useQuery(staffNamesQuery);
  const names = new Map([...(staff ?? [])].flatMap(([id, name]) => (id ? [[id, name] as const] : [])));
  const [notice, setNotice] = useState('');
  const change = async (update: AnalysisSettingsUpdate) => {
    setNotice('');
    try {
      await send.settings(s.version, update);
      setNotice('바꿨습니다');
    } catch (error) {
      setNotice(assistantProblem(error));
    }
    await Promise.all([reload.settings(client), reload.assistant(client)]);
  };
  return (
    <div className="assistant-scroll col" style={{ gap: 16 }}>
      <h3 className="t-md fw-b">분석 도우미 설정</h3>
      <div className="row between" style={{ gap: 8, alignItems: 'center' }}>
        <span className="t-sm">{s.isOpen ? '도우미를 켜 두었습니다' : '도우미를 꺼 두었습니다'}</span>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void change({ isOpen: !s.isOpen })}>{s.isOpen ? '끄기' : '켜기'}</button>
      </div>
      <div className="col" style={{ gap: 6 }}>
        <span className="t-sm">지표에 없는 질문에 AI가 계산을 쓰기</span>
        <div className="row wrap" style={{ gap: 6 }} role="group" aria-label="조회 SQL 작성">
          {MODES.map((m) => <button key={m.key} className={`chip chip-sm${s.sqlMode === m.key ? ' is-selected' : ''}`} type="button" aria-pressed={s.sqlMode === m.key} onClick={() => void change({ sqlMode: m.key })}>{m.label}</button>)}
        </div>
        {s.stoppedReason ? <p className="t-sm" role="alert">최근 확인한 답 가운데 {s.recentWrong}개가 틀려 저절로 꺼졌습니다. 지시문이나 모델을 고치고 정답 질문을 다시 돌려야 켤 수 있습니다.</p> : null}
      </div>
      <p className="t-sm" role="status">{notice}</p>
      <Checks settings={s} />
      {isNearLimit(s) ? <p className="t-sm fw-b" role="alert">이번 달 상한의 80%를 넘게 썼습니다. 다 쓰면 다음 달까지 새 질문을 받지 않습니다</p> : null}
      <p className="t-sm">{`이번 달 사용료 ${usd(s.spentUsd)} / ${usd(s.limitUsd)} (그 가운데 조회 SQL ${usd(s.spentSqlUsd)} / ${usd(s.limitSqlUsd)})`}</p>
      <People title="확인 담당자" hint="AI가 쓴 계산의 질문과 답을 보고 맞고 틀림을 정합니다" chosen={s.reviewers} names={names} onChange={(reviewers) => void change({ reviewers })} />
      <People title="시범에 더할 사람" hint="총괄 책임자는 늘 시범 대상입니다" chosen={s.pilotMembers} names={names} onChange={(pilotMembers) => void change({ pilotMembers })} />
      <EvaluationPaste onSave={(evaluation) => void change({ evaluation })} />
      <p className="t-xs muted">{`지시문 판 ${s.promptVersion}`}</p>
    </div>
  );
}

export function SettingsForm() {
  const { data, isPending } = useQuery(settingsQuery);
  if (isPending) return <p className="assistant-scroll t-sm" role="status">설정을 불러오는 중입니다…</p>;
  return data ? <Form settings={data} /> : <p className="assistant-scroll t-sm" role="alert">설정을 불러오지 못했습니다</p>;
}
