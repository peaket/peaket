// 질문 적기. 확인 담당자는 묻기 전에 정답을 적을 수 있다(ADR-0669 '시범 운영 기준' 9: 스스로 물은 답은 먼저 적은 정답이 있어야 확인한다).
import { useId, useState, type FormEvent } from 'react';
import { assistant, useAssistantStore } from '../model/assistant-store';

const QUESTION_MAX = 500;

export interface AskFormProps {
  canAsk: boolean;
  isReviewer: boolean;
  onAsk(text: string, expectedAnswer?: string): void;
}

export function AskForm({ canAsk, isReviewer, onAsk }: AskFormProps) {
  const id = useId();
  const draft = useAssistantStore((s) => s.draft);
  const [expected, setExpected] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (text === '' || !canAsk) return;
    onAsk(text, expected.trim() || undefined);
    assistant.setDraft('');
    setExpected('');
  };
  return (
    <form className="assistant-form" onSubmit={submit}>
      {isReviewer ? (
        <label className="field" htmlFor={`${id}-expected`}>
          <span className="t-xs">정답 먼저 적기(이 답을 확인하려면)</span>
          <input className="input input-sm" id={`${id}-expected`} maxLength={QUESTION_MAX} value={expected} placeholder="예: VIP석 40석, R석 80석" onChange={(e) => setExpected(e.target.value)} />
        </label>
      ) : null}
      <div className="row" style={{ gap: 8, alignItems: 'end' }}>
        <label className="sr-only" htmlFor={id}>질문</label>
        <textarea
          className="textarea"
          id={id}
          rows={2}
          maxLength={QUESTION_MAX}
          value={draft}
          placeholder="이 공연에 대해 물어보세요"
          onChange={(e) => assistant.setDraft(e.target.value)}
          onKeyDown={(e) => {
            // 한글을 조합하는 중의 엔터는 글자를 맺는 것이라 보내지 않는다
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
          }}
        />
        <button className="btn btn-primary btn-sm" type="submit" disabled={!canAsk || draft.trim() === ''}>보내기</button>
      </div>
      <p className="t-xs muted">답이 틀릴 수 있습니다. 이름이나 연락처는 적지 마세요</p>
    </form>
  );
}
