// 질문 하나와 그 결과(d5 §7.2의 상태들). 서로 다른 상태는 부품을 나눠 그린다.
import type { AnalysisQuestion } from '@peaket/api-client/model';
import { cannotText, stepText } from '../model/assistant-text';
import { AnswerCard, type AnswerCardProps } from './AnswerCard';

function Running({ step, onCancel }: { step: AnalysisQuestion['step']; onCancel(): void }) {
  return (
    <div className="row between" style={{ gap: 8, alignItems: 'center' }}>
      <p className="t-sm" role="status">{stepText(step)}</p>
      <button className="btn btn-outline btn-sm" type="button" onClick={onCancel}>중지</button>
    </div>
  );
}

function AskBack({ askBack, canAsk, onAsk }: { askBack: NonNullable<AnalysisQuestion['askBack']>; canAsk: boolean; onAsk(text: string): void }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <p className="t-md fw-b">{askBack.question}</p>
      <div className="row wrap" style={{ gap: 6 }}>
        {askBack.options.map((option) => <button key={option} className="btn btn-outline btn-sm" type="button" disabled={!canAsk} onClick={() => onAsk(option)}>{option}</button>)}
      </div>
    </div>
  );
}

function CannotAnswer({ cannot, canAsk, onAsk }: { cannot: NonNullable<AnalysisQuestion['cannotAnswer']>; canAsk: boolean; onAsk(text: string): void }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      <p className="t-md fw-b">{cannotText(cannot)}</p>
      {cannot.instead.length > 0 ? (
        <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
          <span className="t-xs muted">대신 볼 수 있는 것</span>
          {cannot.instead.map((label) => <button key={label} className="btn btn-outline btn-sm" type="button" disabled={!canAsk} onClick={() => onAsk(label)}>{label}</button>)}
        </div>
      ) : null}
    </div>
  );
}

const ENDED_TEXT: Readonly<Record<string, string>> = {
  UNAVAILABLE: '지금은 분석 도우미를 쓸 수 없습니다. 리포트와 고정한 차트는 그대로 볼 수 있습니다',
  CANCELLED: '중지했습니다',
};

export interface QuestionItemProps extends Omit<AnswerCardProps, 'question'> {
  question: AnalysisQuestion;
  onCancel(): void;
}

export function QuestionItem({ question, onCancel, ...answerProps }: QuestionItemProps) {
  const { answer, askBack, cannotAnswer, status } = question;
  const { canAsk, onAsk } = answerProps;
  const result = () => {
    if (status === 'RUNNING') return <Running step={question.step} onCancel={onCancel} />;
    if (answer) return <AnswerCard {...answerProps} question={{ ...question, answer }} />;
    if (askBack) return <AskBack askBack={askBack} canAsk={canAsk} onAsk={onAsk} />;
    if (cannotAnswer) return <CannotAnswer cannot={cannotAnswer} canAsk={canAsk} onAsk={onAsk} />;
    return <p className="t-sm">{ENDED_TEXT[status] ?? '답을 만들지 못했습니다. 다시 물어 주세요'}</p>;
  };
  return (
    <li className="col" style={{ gap: 8 }}>
      <p className="assistant-ask t-sm">{question.text}</p>
      {result()}
    </li>
  );
}
