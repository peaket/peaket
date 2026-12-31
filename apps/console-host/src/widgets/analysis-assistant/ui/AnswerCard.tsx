// 답 하나(d5 §7.2): 출처 → 결론 → 설명 → 그림 → 계산 방법·CSV·고정·다른 모양 → 이어서 물을 질문 → 맞아요·틀려요.
import { useState } from 'react';
import type { AnalysisAnswer, AnalysisBlock, AnalysisMetricInfo, AnalysisQuestion } from '@peaket/api-client/model';
import { assistantProblem, templateText } from '../model/assistant-text';
import { downloadCsv, send } from '../model/assistant-queries';
import { AnswerBlock, AnswerTable } from './AnswerBlock';
import { ProvenanceLine } from './ProvenanceLine';

type Shown = 'chart' | 'table' | 'method';
const SHOWN: readonly { key: Shown; label: string }[] = [
  { key: 'chart', label: '차트' },
  { key: 'table', label: '표' },
  { key: 'method', label: '계산 방법' },
];

function Method({ metrics, sql }: { metrics: readonly AnalysisMetricInfo[]; sql: string | null }) {
  return (
    <div className="col t-sm" style={{ gap: 8 }}>
      {metrics.map((m) => (
        <p key={m.label}>
          <span className="fw-b">{m.label}</span>
          {`: ${m.explain}. 기간은 ${m.period}입니다.`}
          {m.hasSource ? null : <span className="muted"> 이 지표는 아직 셀 수 없습니다.</span>}
        </p>
      ))}
      {sql ? (
        <>
          <p className="muted">AI가 쓰고 서버가 검사한 뒤 실행한 조회입니다.</p>
          <pre className="assistant-sql"><code>{sql}</code></pre>
        </>
      ) : null}
    </div>
  );
}

function Drawings({ blocks, answer }: { blocks: readonly AnalysisBlock[]; answer: AnalysisAnswer }) {
  if (answer.table.rows.length === 0) return <p className="t-md fw-b">조건에 맞는 기록이 없습니다</p>;
  return (
    <>
      {blocks.map((block, i) => <AnswerBlock key={`${block.template}-${i}`} block={block} table={answer.table} />)}
    </>
  );
}

export interface AnswerCardProps {
  question: AnalysisQuestion & { answer: AnalysisAnswer };
  /** 질문을 보낼 수 있는지. 지난 대화를 볼 때와 앞 질문이 도는 동안에는 꺼진다 */
  canAsk: boolean;
  onAsk(text: string): void;
  onChanged(): void;
  onPinned(): void;
}

export function AnswerCard({ question, canAsk, onAsk, onChanged, onPinned }: AnswerCardProps) {
  const { answer, questionId, feedback } = question;
  const [shown, setShown] = useState<Shown>('chart');
  const [other, setOther] = useState<AnalysisBlock | null>(null);
  const [notice, setNotice] = useState('');
  const isAiQuery = answer.provenance.source === 'AI_SQL';
  const isReplaced = answer.provenance.tierTotals === 'DIFFERENT';
  const isEmpty = answer.table.rows.length === 0;
  const blocks = other ? [other] : answer.blocks;

  const run = async (work: () => Promise<unknown>, done: string, after?: () => void) => {
    setNotice('');
    try {
      await work();
      setNotice(done);
      after?.();
    } catch (error) {
      setNotice(assistantProblem(error));
    }
  };

  return (
    <article className={`assistant-answer${isAiQuery ? ' is-ai-query' : ''}`}>
      <ProvenanceLine provenance={answer.provenance} />
      {answer.conclusion ? <p className="t-md fw-b">{answer.conclusion}</p> : null}
      {!answer.conclusion && !isEmpty && !isReplaced ? <p className="t-sm muted">답변 문장을 만들지 못해 숫자만 보입니다</p> : null}
      {answer.explanation ? <p className="t-sm">{answer.explanation}</p> : null}

      {shown === 'chart' ? <Drawings blocks={blocks} answer={answer} /> : null}
      {shown === 'table' ? <AnswerTable caption="답의 표" table={answer.table} /> : null}
      {shown === 'method' ? <Method metrics={answer.metrics} sql={answer.sql} /> : null}

      <div className="row wrap" style={{ gap: 6 }}>
        {SHOWN.map((s) => (
          <button key={s.key} className={`chip chip-sm${shown === s.key ? ' is-selected' : ''}`} type="button" aria-pressed={shown === s.key} onClick={() => setShown(s.key)}>{s.label}</button>
        ))}
        {isEmpty ? null : (
          <>
            <button className="chip chip-sm" type="button" onClick={() => void run(() => downloadCsv({ questionId, answer }), 'CSV를 받았습니다')}>CSV</button>
            {isReplaced || !blocks[0] ? null : (
              <button className="chip chip-sm" type="button" onClick={() => void run(() => send.pin(questionId, blocks[0]!.template), '리포트 아래에 고정했습니다', onPinned)}>고정</button>
            )}
          </>
        )}
        {answer.alternatives.length > 1 ? (
          <label className="row t-xs" style={{ gap: 6 }}>
            다른 모양으로 보기
            <select
              className="input input-sm"
              value={blocks[0]?.template ?? ''}
              onChange={(e) => {
                setOther(answer.alternatives.find((b) => b.template === e.target.value) ?? null);
                setShown('chart');
              }}
            >
              {answer.alternatives.map((b) => <option key={b.template} value={b.template}>{templateText(b.template)}</option>)}
            </select>
          </label>
        ) : null}
      </div>

      {canAsk && answer.followUps.length > 0 ? (
        <div className="row wrap" style={{ gap: 6 }} role="group" aria-label="이어서 물을 질문">
          {answer.followUps.map((text) => <button key={text} className="btn btn-outline btn-sm" type="button" onClick={() => onAsk(text)}>{text}</button>)}
        </div>
      ) : null}
      <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
        <button className="btn btn-ghost btn-sm" type="button" aria-pressed={feedback === 'GOOD'} onClick={() => void run(() => send.feedback(questionId, 'GOOD'), '알려 주셔서 고맙습니다', onChanged)}>맞아요</button>
        <button className="btn btn-ghost btn-sm" type="button" aria-pressed={feedback === 'BAD'} onClick={() => void run(() => send.feedback(questionId, 'BAD'), '알려 주셔서 고맙습니다', onChanged)}>틀려요</button>
        <span className="t-xs muted" role="status">{notice}</span>
      </div>
    </article>
  );
}
