'use client';
// SCR-064 초대 대화상자(d5 §7.12 '초대 보내기'). 역할로 줄 수 있는 값은 부르는 쪽이 고른다.
// commander 역할은 초대로 주지 않고, 파트너 역할이면 소속 파트너사를 고른다(authz-matrix §6.1).
import { useEffect, useState } from 'react';
import { Overlay } from '@/shared/ui/Overlay';
import { inviteRolesFor, isPartnerRole, roleLabel, type InviteDraft, type InviteRole, type PromoterOption } from '../model/accounts';

export function InviteDialog({
  open,
  actorRole,
  promoters,
  busy,
  error,
  onClose,
  onSubmit,
}: {
  open: boolean;
  actorRole: string;
  promoters: readonly PromoterOption[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (draft: InviteDraft) => void;
}) {
  const roles = inviteRolesFor(actorRole);
  const first = (roles.includes('viewer') ? 'viewer' : roles[0]) ?? 'partner_admin';
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<InviteRole>(first);
  const [promoterId, setPromoterId] = useState('');

  useEffect(() => {
    if (!open) return;
    setEmail('');
    setDisplayName('');
    setRole(first);
    setPromoterId('');
    // open이 바뀔 때만 새 초대를 시작한다. first·roles는 역할이 바뀌면 다시 계산된다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const opsRoles = roles.filter((r) => r !== 'partner_admin' && r !== 'partner_member');
  const partnerRoles = roles.filter((r) => r === 'partner_admin' || r === 'partner_member');
  const needsPartner = isPartnerRole(role);

  const submit = () => {
    if (busy) return;
    onSubmit({ email, displayName, role, promoterId: needsPartner ? promoterId : '' });
  };

  return (
    <Overlay onClose={busy ? () => undefined : onClose}>
      <form
        className="dialog col"
        role="dialog"
        aria-modal="true"
        aria-labelledby="acc-invite-h"
        aria-describedby="acc-invite-d"
        style={{ gap: 12, maxWidth: 560 }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2 className="dialog-title" id="acc-invite-h">
          관리 계정 초대
        </h2>
        <p className="t-sm muted" id="acc-invite-d">
          초대 링크는 24시간 동안 한 번만 쓸 수 있습니다. 받은 분이 비밀번호와 인증 앱을 등록하면 활성이 됩니다.
        </p>
        <label className="field">
          <span className="label">업무 이메일 (필수)</span>
          <input className="input" type="email" autoComplete="off" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span className="label">표시 이름 (필수)</span>
          <input className="input" type="text" autoComplete="off" maxLength={30} value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          <span className="hint">계정 표와 권한 이력에 보이는 이름입니다. 30자까지 씁니다.</span>
        </label>
        <label className="field">
          <span className="label">역할 (필수)</span>
          <select className="input" value={role} onChange={(e) => setRole(e.currentTarget.value as InviteRole)} required>
            {opsRoles.length > 0 ? (
              <optgroup label="운영자·CS">
                {opsRoles.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {partnerRoles.length > 0 ? (
              <optgroup label="파트너 계정">
                {partnerRoles.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
          <span className="hint">
            초대로는 commander 역할을 주지 않습니다. commander는 다른 역할로 초대해 활성화한 뒤 역할 변경과 다른 commander의 승인(2인)으로 줍니다.
          </span>
        </label>
        {needsPartner ? (
          <label className="field">
            <span className="label">소속 파트너 (필수)</span>
            {promoters.length > 0 ? (
              <select className="input" value={promoterId} onChange={(e) => setPromoterId(e.currentTarget.value)} required>
                <option value="">파트너사를 고르세요</option>
                {promoters.map((p) => (
                  <option key={p.promoterId} value={p.promoterId}>
                    {p.legalName}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                type="text"
                autoComplete="off"
                placeholder="파트너사 ID"
                value={promoterId}
                onChange={(e) => setPromoterId(e.currentTarget.value)}
                required
              />
            )}
            <span className="hint">파트너사마다 활성 파트너 관리자가 1명 이상 있어야 합니다. 첫 계정은 파트너 관리자로 초대합니다.</span>
          </label>
        ) : null}
        {error ? (
          <p className="t-sm" role="alert" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" onClick={onClose} disabled={busy}>
            초대하지 않고 닫기
          </button>
          <button className="btn btn-primary" type="submit" disabled={busy || email.trim() === '' || displayName.trim() === '' || (needsPartner && promoterId.trim() === '')}>
            {busy ? '보내는 중…' : '초대 링크 보내기'}
          </button>
        </div>
        <p className="t-xs muted">보내기 직전에 비밀번호·인증 앱 코드로 다시 인증하고, 등록한 패스키로 한 번 더 확인합니다.</p>
      </form>
    </Overlay>
  );
}
