'use client';
// 문의 상세의 추가 문의(10~2,000자). POST /v1/inquiries/{inquiryId}/messages로 보낸다.
// 닫힌 문의(409)는 부모가 닫힘 화면으로 바꾸고, 없는 문의(404)·로그인(401)도 부모에게 알린다.
// 422 길이·5xx·오프라인은 이 칸 안에서 안내하고 입력을 지우지 않는다.
import { useRef, useState, type FormEvent } from 'react';
import { TextArea } from '@peaket/ds/TextArea';
import { inquiryProblem, type InquiryMessage } from '@/entities/inquiry';
import { addInquiryMessage } from '@/entities/inquiry/browser';
import { useToast } from '@/shared/ui/toast';

const BODY_MAX = 2000;

export interface InquiryMessageFormProps {
  id: string;
  inquiryId: string;
  onSent: (message: InquiryMessage) => void;
  onClosed: () => void;
  onGone: () => void;
  onAuth: () => void;
}

export function InquiryMessageForm({ id, inquiryId, onSent, onClosed, onGone, onAuth }: InquiryMessageFormProps) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const lastAttempt = useRef<{ key: string; body: string } | null>(null);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const body = text.trim();
    if (Array.from(body).length < 10) {
      setError('내용을 10자 이상 써 주세요');
      document.getElementById(id)?.focus();
      return;
    }
    // 같은 본문을 다시 보내면 같은 멱등 키를 쓴다(응답을 못 받고 다시 눌러도 한 번만 기록)
    const previous = lastAttempt.current;
    const key = previous !== null && previous.body === body ? previous.key : crypto.randomUUID();
    lastAttempt.current = { key, body };
    setBusy(true);
    setError(undefined);
    setProblem(undefined);
    try {
      const saved = await addInquiryMessage(inquiryId, body, key);
      lastAttempt.current = null;
      setText('');
      toast('추가 문의를 보냈습니다');
      onSent(saved);
    } catch (e) {
      const p = inquiryProblem(e, 'message');
      if (p.kind === 'auth') {
        onAuth();
        return;
      }
      if (p.kind === 'conflict') {
        onClosed();
        return;
      }
      if (p.kind === 'not-found') {
        onGone();
        return;
      }
      if (p.field === 'body') {
        setError(p.message);
        document.getElementById(id)?.focus();
      } else {
        setProblem(p.message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {problem !== undefined ? (
        <p className="banner banner-warning" role="alert">
          {problem}
        </p>
      ) : null}
      <form className="col" style={{ gap: 12 }} noValidate onSubmit={(e) => void onSubmit(e)} aria-label="추가 문의">
        <TextArea
          id={id}
          label="추가로 문의할 내용"
          requiredMark
          hint="10~2,000자"
          maxLength={BODY_MAX}
          value={text}
          onChange={(e) => setText(e.target.value)}
          error={error}
        />
        <div className="col gap-3 md:flex-row md:flex-wrap md:items-center md:justify-between lg:flex-nowrap lg:gap-4">
          <button className="btn btn-outline btn-lg btn-block md:order-2 md:w-auto" type="submit" aria-busy={busy ? true : undefined} disabled={busy}>
            {busy ? (
              <>
                <span className="spinner" aria-hidden="true" />
                보내는 중
              </>
            ) : (
              '추가 문의 보내기'
            )}
          </button>
          <p className="t-xs muted md:order-1 md:grow">답변을 받은 뒤 14일 동안 추가 문의가 없으면 문의가 닫힙니다.</p>
        </div>
      </form>
    </>
  );
}
