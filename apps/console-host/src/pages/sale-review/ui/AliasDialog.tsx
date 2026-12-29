// SCR-048 다른 이름 고치기(POL-045, ADR-0093·0094). 목록을 통째로 바꾸고, 사유는 감사 기록에 남는다. 아티스트·공연장·공연이 함께 쓴다.
import { useState, type FormEvent } from 'react';
import { OUTCOME_UNKNOWN_TEXT, isOutcomeUnknown } from '@/shared/api/write-outcome';
import { Overlay } from '@/shared/ui/Overlay';
import { aliasesOf, aliasIssue, namesProblem } from '../model/search-names';

export interface AliasDialogProps {
  name: string;
  aliases: readonly string[];
  max: number;
  onSave(aliases: string[], reason: string): Promise<void>;
  /** 저장했다. 부르는 쪽이 다시 읽고 창을 닫는다 */
  onSaved(): void;
  onClose(): void;
}

export function AliasDialog({ name, aliases, max, onSave, onSaved, onClose }: AliasDialogProps) {
  const [text, setText] = useState(aliases.join('\n'));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const next = aliasesOf(text);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const issue = aliasIssue(next, max) ?? (reason.trim() === '' ? '사유를 적어 주세요' : null);
    setProblem(issue);
    if (issue) return;
    setBusy(true);
    try {
      await onSave(next, reason.trim());
      onSaved();
    } catch (error) {
      setProblem(isOutcomeUnknown(error) ? OUTCOME_UNKNOWN_TEXT : namesProblem(error));
      setBusy(false);
    }
  };

  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="sr-alias-t" aria-describedby="sr-alias-d" onSubmit={(e) => void save(e)} noValidate>
        <h2 className="dialog-title" id="sr-alias-t">&apos;{name}&apos;의 다른 이름 고치기</h2>
        <p className="t-sm" id="sr-alias-d">공연·아티스트·공연장의 다른 이름을 고칩니다. 검색에만 쓰고 화면에 보이는 이름은 바꾸지 않습니다. 사유를 꼭 적고 감사 로그에 남습니다.</p>
        <label className="field">
          <span className="label">다른 이름(한 줄에 하나, {next.length}/{max}개)</span>
          <textarea className="textarea" id="sr-alias-text" rows={6} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">사유 (필수)</span>
          <input className="input" id="sr-alias-reason" value={reason} maxLength={500} disabled={busy} onChange={(e) => setReason(e.target.value)} />
        </label>
        {problem ? <p className="error-msg" role="alert">{problem}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={onClose} disabled={busy}>닫기</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? '저장하는 중…' : '저장'}</button>
        </div>
      </form>
    </Overlay>
  );
}
