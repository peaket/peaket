// 대화 하나(d5 §7.2): 첫 화면, 질문과 답, 질문 적기. 화면의 회차가 바뀌면 저절로 옮기지 않고 묻는다.
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AnalysisAssistant, AnalysisQuestion } from '@peaket/api-client/model';
import { EventName } from '@/features/event-picker';
import { assistantProblem } from '../model/assistant-text';
import { conversationQuery, reload, send } from '../model/assistant-queries';
import { assistant, useAssistantStore } from '../model/assistant-store';
import { AskForm } from './AskForm';
import { QuestionItem } from './QuestionItem';

function FirstScreen({ suggestions, canAsk, onAsk }: { suggestions: readonly string[]; canAsk: boolean; onAsk(text: string): void }) {
  return (
    <div className="col" style={{ gap: 12 }}>
      <h3 className="t-lg">무엇이 궁금하세요?</h3>
      <div className="col" style={{ gap: 6, alignItems: 'start' }}>
        {suggestions.map((text) => <button key={text} className="btn btn-outline btn-sm" type="button" disabled={!canAsk} onClick={() => onAsk(text)}>{text}</button>)}
      </div>
    </div>
  );
}

function OtherEventNotice({ eventId }: { eventId: string }) {
  return (
    <div className="banner" role="status">
      <div className="banner-body t-sm">
        화면의 회차가 바뀌었습니다. 분석 대상을 <EventName eventId={eventId} />(으)로 바꿀까요?
      </div>
      <button className="btn btn-outline btn-sm" type="button" onClick={() => assistant.startOver(eventId)}>새 대화로 바꾸기</button>
    </div>
  );
}

/** 새 답은 화면 낭독기에 결론 한 줄만 알린다 */
const spokenAnswer = (last: AnalysisQuestion | undefined): string => {
  if (!last || last.status === 'RUNNING') return '';
  return last.answer?.conclusion ?? last.askBack?.question ?? '답이 나왔습니다';
};

export interface ChatProps {
  /** 화면에서 고른 회차 */
  screenEventId: string;
  status: AnalysisAssistant;
}

export function Chat({ screenEventId, status }: ChatProps) {
  const client = useQueryClient();
  const conversationId = useAssistantStore((s) => s.conversationId);
  const chosenEventId = useAssistantStore((s) => s.eventId);
  const eventId = conversationId && chosenEventId ? chosenEventId : screenEventId;
  const { data: questions = [], isError } = useQuery({ ...conversationQuery(conversationId ?? ''), enabled: conversationId !== null });
  const [problem, setProblem] = useState('');
  const [isSending, setSending] = useState(false);
  const isRunning = questions.some((q) => q.status === 'RUNNING');
  const canAsk = status.state === 'READY' && !isRunning && !isSending;
  const end = useRef<HTMLDivElement>(null);
  const last = questions.at(-1);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [last?.questionId, last?.status]);

  const ask = async (text: string, expectedAnswer?: string) => {
    setProblem('');
    setSending(true);
    try {
      const asked = await send.ask(eventId, { text, ...(conversationId ? { conversationId } : {}), ...(expectedAnswer ? { expectedAnswer } : {}) });
      assistant.continueWith(eventId, asked.conversationId);
      await reload.conversation(client, asked.conversationId);
      void reload.assistant(client);
    } catch (error) {
      assistant.setDraft(text);
      setProblem(assistantProblem(error));
    } finally {
      setSending(false);
    }
  };
  const refresh = () => conversationId && void reload.conversation(client, conversationId);
  const cancel = async (questionId: string) => {
    await send.cancel(questionId).catch((error: unknown) => setProblem(assistantProblem(error)));
    refresh();
  };

  return (
    <>
      <div className="assistant-scroll">
        <p className="t-xs muted"><EventName eventId={eventId} /></p>
        {eventId === screenEventId ? null : <OtherEventNotice eventId={screenEventId} />}
        {questions.length === 0 ? <FirstScreen suggestions={status.suggestions} canAsk={canAsk} onAsk={(text) => void ask(text)} /> : null}
        <ol className="assistant-list">
          {questions.map((q) => (
            <QuestionItem key={q.questionId} question={q} canAsk={canAsk} onAsk={(text) => void ask(text)} onCancel={() => void cancel(q.questionId)} onChanged={refresh} onPinned={() => void reload.pins(client)} />
          ))}
        </ol>
        {isError ? <p className="t-sm" role="alert">대화를 읽지 못했습니다. 잠시 뒤 다시 열어 주세요</p> : null}
        {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
        <div ref={end} />
      </div>
      <p className="sr-only" aria-live="polite">{spokenAnswer(last)}</p>
      <AskForm canAsk={canAsk} isReviewer={status.isReviewer} onAsk={(text, expected) => void ask(text, expected)} />
    </>
  );
}
