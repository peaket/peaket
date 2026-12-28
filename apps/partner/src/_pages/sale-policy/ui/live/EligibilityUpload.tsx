'use client';
// SCR-024 명단 올리기(파트너 관리자). 키와 이름은 이 칸의 값만 쓴다(ADR-0520 결정 6). 있는 키면 바꿔 넣는다고 묻고 보낸다.
import { useRef, useState } from 'react';
import { Button } from '@peaket/ds/Button';
import { Field, fieldControlProps } from '@peaket/ds/Field';
import { TextField } from '@peaket/ds/TextField';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { uploadEligibility, type EligibilityList, type UploadResult } from '../../model/api';
import { isListLocked, isUnanswered, uploadFailureText } from '../../model/failures';
import { uploadErrorsOf, type UploadDraft, type UploadErrors } from '../../model/upload-check';

const FILE_ID = 'list-file';
const EMPTY: UploadDraft = { key: '', name: '', file: null };

export interface EligibilityUploadProps {
  productionId: string;
  /** 지금 올라가 있는 명단. 목록을 읽지 못했거나 읽는 중이면 null */
  known: readonly EligibilityList[] | null;
  /** 실무자면 꺼진 까닭이 적힌 자리 */
  adminReasonId?: string;
  /** 올렸거나, 그 사이 잠겼거나, 답을 받지 못해 올라갔는지 모른다. 목록을 다시 읽는다 */
  onMayHaveChanged: () => void;
  onFailed: (error: unknown) => void;
}

export function EligibilityUpload({ productionId, known, adminReasonId, onMayHaveChanged, onFailed }: EligibilityUploadProps) {
  const [draft, setDraft] = useState(EMPTY);
  const [errors, setErrors] = useState<UploadErrors>({});
  const [isAsking, setIsAsking] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<{ name: string; counts: UploadResult } | null>(null);
  // 파일 칸의 값은 브라우저가 들고 있어, 비우려면 칸을 새로 만든다
  const [fileFieldKey, setFileFieldKey] = useState(0);
  const sending = useRef(false);
  // 올릴 수 없는 실무자에게 적을 수 있는 칸을 열어 두지 않는다
  const isInputOff = isSending || adminReasonId !== undefined;
  const existing = known?.find((x) => x.key === draft.key);

  function change(patch: Partial<UploadDraft>) {
    setDraft((now) => ({ ...now, ...patch }));
    setErrors((now) => Object.fromEntries(Object.entries(now).filter(([field]) => !(field in patch))));
  }

  function check() {
    const found = uploadErrorsOf(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    // 목록을 모르면 있는 키인지도 모르므로 묻는다
    if (known === null || existing) setIsAsking(true);
    else void send();
  }

  async function send() {
    const { file } = draft;
    if (sending.current || file === null) return;
    sending.current = true;
    setIsAsking(false);
    setIsSending(true);
    setFailure(null);
    setResult(null);
    const name = draft.name.trim();
    try {
      const counts = await uploadEligibility(productionId, draft.key, name, file);
      setResult({ name, counts });
      setDraft(EMPTY);
      setFileFieldKey((n) => n + 1);
      onMayHaveChanged();
    } catch (error) {
      setFailure(uploadFailureText(error));
      if (isUnanswered(error) || isListLocked(error)) onMayHaveChanged();
      onFailed(error);
    } finally {
      sending.current = false;
      setIsSending(false);
    }
  }

  const messages = [...Object.values(errors), ...(failure ? [failure] : [])];
  return (
    <div className="col max-md:hidden" style={{ gap: 12 }}>
      <div className="divider" />
      <div className="grid grid-cols-2 items-start gap-3">
        <TextField
          id="list-key"
          label="명단 키"
          size="sm"
          hint="영문 소문자·숫자·하이픈 3~32자. 규칙이 이 키로 명단을 가리킵니다"
          disabled={isInputOff}
          value={draft.key}
          onChange={(e) => change({ key: e.target.value })}
          error={errors.key}
        />
        <TextField id="list-name" label="명단 이름" size="sm" disabled={isInputOff} value={draft.name} onChange={(e) => change({ name: e.target.value })} error={errors.name} />
      </div>
      <Field id={FILE_ID} label="명단 파일" hint="한 줄에 회원 코드 하나씩 적은 CSV·텍스트, 8MB까지" error={errors.file}>
        <input
          key={fileFieldKey}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          disabled={isInputOff}
          {...fieldControlProps({ id: FILE_ID, hint: true, error: errors.file })}
          onChange={(e) => change({ file: e.target.files?.[0] ?? null })}
        />
      </Field>
      {messages.length > 0 ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {messages.join('. ')}
        </span>
      ) : null}
      {result ? <Result name={result.name} counts={result.counts} /> : null}
      <Button style={{ alignSelf: 'flex-start' }} variant="outline" size="sm" loading={isSending} disabled={isSending} disabledReasonId={adminReasonId} onClick={check}>
        명단 올리기
      </Button>
      {isAsking ? (
        <ConfirmDialog title="명단을 바꿔 넣을까요?" confirmLabel="바꿔 넣기" onCancel={() => setIsAsking(false)} onConfirm={() => void send()}>
          {existing ? (
            <p>
              키 {existing.key}에는 &apos;{existing.name}&apos;({existing.memberCount.toLocaleString('ko-KR')}명)이 있습니다. 올리면 그 명단을 이 파일로 바꿔 넣습니다.
            </p>
          ) : (
            <p>명단 목록을 읽지 못해 키 {draft.key}의 명단이 있는지 모릅니다. 있으면 그 명단을 이 파일로 바꿔 넣습니다.</p>
          )}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function Result({ name, counts }: { name: string; counts: UploadResult }) {
  return (
    <div className="banner banner-info" role="status">
      <i className="ic ic-check" aria-hidden="true" />
      <div className="banner-body col" style={{ gap: 4 }}>
        <span className="banner-title">&apos;{name}&apos;을(를) 올렸습니다</span>
        <span>반영 {counts.applied.toLocaleString('ko-KR')}명</span>
        <span>{lineText('형식 오류', counts.invalidLineCount, counts.invalidLines)}</span>
        <span>{lineText('없는 코드', counts.unknownLineCount, counts.unknownLines)}</span>
      </div>
    </div>
  );
}

/** '형식 오류 3줄(행 번호 4, 9, 17)'. 서버는 행 번호를 앞의 것 몇 개만 줄 수 있다 */
function lineText(what: string, count: number, lines: readonly number[]): string {
  if (count === 0) return `${what} 0줄`;
  const more = count > lines.length ? ' 외' : '';
  return `${what} ${count.toLocaleString('ko-KR')}줄(행 번호 ${lines.join(', ')}${more})`;
}
