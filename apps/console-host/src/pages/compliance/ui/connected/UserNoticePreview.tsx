// SCR-032 보안 사고의 이용자 통지 문안(control-tower §9.1). 콘솔은 통지를 보내지 않는다. 문안을 채워 복사하는 곳이다.
import { useState } from 'react';
import { blankCount, USER_NOTICE_LABELS, userNoticeBody, userNoticeKindOf, userNoticeRequired, userNoticeTitle, type UserNoticeKind } from '../../model/user-notice-copy';
import { CopyButton } from './CopyButton';

const KINDS = Object.keys(USER_NOTICE_LABELS) as UserNoticeKind[];

export function UserNoticePreview({ incidentKind, awareAt }: { incidentKind: string; awareAt: string }) {
  const [kind, setKind] = useState<UserNoticeKind>(() => userNoticeKindOf(incidentKind));
  /** 문안마다 고쳐 쓴 본문. 손대지 않은 문안은 틀 그대로다 */
  const [edited, setEdited] = useState<Partial<Record<UserNoticeKind, string>>>({});
  const body = edited[kind] ?? userNoticeBody(kind, { awareAt });
  const title = userNoticeTitle(kind);
  const blanks = blankCount(body);
  return (
    <section className="legal-section" aria-labelledby="incident-copy-h">
      <h4 className="t-sm fw-b" id="incident-copy-h">
        이용자 통지 문안 미리보기
      </h4>
      <div className="banner banner-info" role="note">
        <div className="banner-body">이 화면은 통지를 보내지 않습니다. 문안을 채워 복사하고, 이메일이나 누리집 게시로 통지한 뒤 위 신고·통지 기록에 적어 주세요.</div>
      </div>
      <label className="field">
        <span className="label">문안</span>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as UserNoticeKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {USER_NOTICE_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      <p className="t-sm">
        <span className="muted">제목 </span>
        <span className="fw-b">{title}</span>
      </p>
      <label className="field">
        <span className="label">본문</span>
        <textarea className="textarea legal-textarea legal-copy" rows={14} value={body} onChange={(e) => setEdited((prev) => ({ ...prev, [kind]: e.target.value }))} />
      </label>
      <p className="t-sm" role="status">
        {blanks > 0 ? `아직 채우지 않은 [ ] 칸이 ${blanks}개 있습니다. 모두 채운 뒤에 통지해 주세요.` : '빈칸을 모두 채웠습니다.'}
      </p>
      <CopyButton value={`${title}\n\n${body}`} label="통지 문안" text="통지 문안 복사" />
      <p className="hint">꼭 들어갈 내용: {userNoticeRequired(kind).join(' · ')}</p>
      <p className="hint">유출된 값 자체는 본문에 쓰지 않고 항목 이름만 씁니다. 로그인이나 정보 입력을 요구하는 링크도 넣지 않습니다. 여기에 적은 글은 저장하지 않습니다.</p>
    </section>
  );
}
