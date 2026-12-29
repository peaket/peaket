// SCR-073 새 판 등록 대화상자(openapi createOpsNotificationTemplate). 코드에 있는 판만 201이 된다.
import { useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { createIssue, KIND_LABEL, LOCALES, LOCALE_LABEL, type NotificationLocale } from '../model/notification-templates';

export interface CreateDraft {
  kind: string;
  locale: NotificationLocale;
  version: string;
}

/** 이 화면이 이름을 모르는 새 종류. 코드 이름을 직접 적는다 */
const OTHER_KIND = 'OTHER';

export interface CreateDialogProps {
  busy: boolean;
  problem: string | null;
  onCreate: (draft: CreateDraft) => void;
  onClose: () => void;
}

export function CreateDialog({ busy, problem, onCreate, onClose }: CreateDialogProps) {
  const [choice, setChoice] = useState('');
  const [typedKind, setTypedKind] = useState('');
  const [locale, setLocale] = useState<NotificationLocale>('ko');
  const [version, setVersion] = useState('1');
  const draft: CreateDraft = { kind: choice === OTHER_KIND ? typedKind : choice, locale, version };
  const issue = choice === '' ? '알림 종류를 골라 주세요' : createIssue(draft);
  const ready = issue === null && !busy;
  return (
    <Overlay onClose={busy ? undefined : onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nt-create-h"
        style={{ maxWidth: 520 }}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onCreate(draft);
        }}
      >
        <h2 className="dialog-title" id="nt-create-h">
          새 버전 등록
        </h2>
        <p className="t-sm">개발자가 배포한 문구만 등록할 수 있습니다. 화면에서 문안을 쓰지 않습니다.</p>
        <label className="field" htmlFor="nt-create-kind">
          <span className="label">알림 종류</span>
          <select className="input" id="nt-create-kind" value={choice} onChange={(e) => setChoice(e.currentTarget.value)}>
            <option value="">골라 주세요</option>
            {Object.entries(KIND_LABEL).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
            <option value={OTHER_KIND}>목록에 없는 새 종류</option>
          </select>
        </label>
        {choice === OTHER_KIND ? (
          <label className="field" htmlFor="nt-create-typed-kind">
            <span className="label">새 종류의 코드 이름</span>
            <input className="input" id="nt-create-typed-kind" type="text" maxLength={64} value={typedKind} onChange={(e) => setTypedKind(e.currentTarget.value)} />
            <span className="hint">개발팀이 코드에 넣은 이름을 그대로 적습니다(영문 대문자와 밑줄).</span>
          </label>
        ) : null}
        <label className="field" htmlFor="nt-create-locale">
          <span className="label">언어</span>
          <select className="input" id="nt-create-locale" value={locale} onChange={(e) => setLocale(e.currentTarget.value as NotificationLocale)}>
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {LOCALE_LABEL[l]}
              </option>
            ))}
          </select>
        </label>
        <label className="field" htmlFor="nt-create-version">
          <span className="label">버전(1 이상의 정수)</span>
          <input className="input" id="nt-create-version" name="notification-template-version" type="number" min={1} step={1} value={version} onChange={(e) => setVersion(e.currentTarget.value)} />
        </label>
        {issue ? (
          <p className="hint" role="status">
            {issue}
          </p>
        ) : null}
        {problem ? (
          <p className="error-msg" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button className="btn btn-primary" type="submit" disabled={!ready}>
            등록
          </button>
        </div>
      </form>
    </Overlay>
  );
}
