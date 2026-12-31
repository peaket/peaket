// AI가 쓴 계산을 사람이 확인하는 곳(ADR-0669 '시범 운영 기준' 6·9·10). 정답을 먼저 적기 전에는 AI의 숫자를 보이지 않는다.
import { useId, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AnalysisReview } from '@peaket/api-client/model';
import { kstDateTime } from '@/shared/lib/kst';
import { assistantProblem } from '../model/assistant-text';
import { reload, reviewQuery, reviewsQuery, send } from '../model/assistant-queries';
import { AnswerBlock, AnswerTable } from './AnswerBlock';
import { ProvenanceLine } from './ProvenanceLine';

const STATUS_TEXT: Readonly<Record<string, string>> = { WAITING_EXPECTED: '정답을 적을 차례', WAITING_VERDICT: '맞는지 정할 차례', CANNOT_CHECK: '확인할 수 없음', DONE: '확인함' };
const VERDICT_TEXT: Readonly<Record<string, string>> = { CORRECT: '맞음', WRONG: '틀림', UNKNOWN: '확인 못 함' };

function ExpectedForm({ isBusy, onSave }: { isBusy: boolean; onSave(text: string): void }) {
  const id = useId();
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onSave(text.trim());
  };
  return (
    <form className="col" style={{ gap: 8 }} onSubmit={submit}>
      <label className="field" htmlFor={id}>
        <span className="label">정답</span>
        <textarea className="textarea" id={id} rows={3} maxLength={500} value={text} placeholder="정한 지표나 직접 계산한 값을 적습니다" onChange={(e) => setText(e.target.value)} />
        <span className="hint">적은 뒤에는 고칠 수 없고, 그다음에 AI의 답이 보입니다</span>
      </label>
      <button className="btn btn-primary btn-sm" type="submit" disabled={isBusy || text.trim() === ''}>정답 적고 답 보기</button>
    </form>
  );
}

function AiAnswer({ answer }: { answer: NonNullable<AnalysisReview['answer']> }) {
  return (
    <div className="assistant-answer is-ai-query">
      <ProvenanceLine provenance={answer.provenance} />
      {answer.conclusion ? <p className="t-md fw-b">{answer.conclusion}</p> : null}
      {answer.blocks.map((b, i) => <AnswerBlock key={i} block={b} table={answer.table} />)}
      <AnswerTable caption="답의 표" table={answer.table} />
      {answer.sql ? <pre className="assistant-sql"><code>{answer.sql}</code></pre> : null}
    </div>
  );
}

function Review({ questionId, onBack }: { questionId: string; onBack(): void }) {
  const client = useQueryClient();
  const { data: review, isPending } = useQuery(reviewQuery(questionId));
  const [problem, setProblem] = useState('');
  const [isBusy, setBusy] = useState(false);
  if (isPending) return <p className="t-sm" role="status">불러오는 중입니다…</p>;
  if (!review) return <p className="t-sm" role="alert">이 답을 불러오지 못했습니다</p>;
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem('');
    try {
      await work();
    } catch (error) {
      setProblem(assistantProblem(error));
    } finally {
      await reload.reviews(client);
      setBusy(false);
    }
  };
  const canDecide = review.status === 'WAITING_VERDICT';
  return (
    <div className="col" style={{ gap: 12 }}>
      <button className="btn btn-text btn-sm" type="button" style={{ alignSelf: 'start' }} onClick={onBack}>목록으로</button>
      <p className="assistant-ask t-sm">{review.text}</p>
      {review.status === 'WAITING_EXPECTED' ? <ExpectedForm isBusy={isBusy} onSave={(text) => void run(() => send.expectedAnswer(questionId, text))} /> : null}
      {review.status === 'CANNOT_CHECK' ? <p className="t-sm">묻기 전에 정답을 적지 않은 내 질문입니다. 이미 AI의 숫자를 보았으므로 맞고 틀림을 정할 수 없습니다.</p> : null}
      {review.expectedAnswer ? <p className="t-sm"><span className="fw-b">먼저 적은 정답</span>{`: ${review.expectedAnswer}`}</p> : null}
      {review.answer ? <AiAnswer answer={review.answer} /> : null}
      {review.verdict ? <p className="t-md fw-b">{VERDICT_TEXT[review.verdict]}</p> : (
        <div className="row wrap" style={{ gap: 6 }} role="group" aria-label="확인 결과">
          <button className="btn btn-outline btn-sm" type="button" disabled={isBusy || !canDecide} onClick={() => void run(() => send.verdict(questionId, 'CORRECT'))}>맞음</button>
          <button className="btn btn-outline btn-sm" type="button" disabled={isBusy || !canDecide} onClick={() => void run(() => send.verdict(questionId, 'WRONG'))}>틀림</button>
          <button className="btn btn-ghost btn-sm" type="button" disabled={isBusy} onClick={() => void run(() => send.verdict(questionId, 'UNKNOWN'))}>확인 못 함</button>
        </div>
      )}
      {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
    </div>
  );
}

export function ReviewDesk() {
  const [opened, setOpened] = useState<string | null>(null);
  const { data, isPending } = useQuery(reviewsQuery);
  if (opened) return <div className="assistant-scroll"><Review key={opened} questionId={opened} onBack={() => setOpened(null)} /></div>;
  return (
    <div className="assistant-scroll">
      <h3 className="t-md fw-b">확인할 답</h3>
      <p className="t-xs muted">AI가 쓴 계산만 나옵니다. 연 일은 감사 기록에 남습니다</p>
      {isPending ? <p className="t-sm" role="status">불러오는 중입니다…</p> : null}
      {!isPending && !data ? <p className="t-sm" role="alert">목록을 불러오지 못했습니다</p> : null}
      {data?.length === 0 ? <p className="t-sm muted">확인할 답이 없습니다</p> : null}
      <ul className="assistant-list">
        {data?.map((r) => (
          <li key={r.questionId}>
            <button className="assistant-row" type="button" onClick={() => setOpened(r.questionId)}>
              <span className="t-sm">{r.text}</span>
              <span className="t-xs muted">{`${STATUS_TEXT[r.status] ?? ''}${r.verdict ? ` · ${VERDICT_TEXT[r.verdict]}` : ''} · ${kstDateTime(r.askedAt)}${r.isMine ? ' · 내가 물음' : ''}`}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
