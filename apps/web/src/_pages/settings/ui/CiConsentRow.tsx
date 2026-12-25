'use client';
import { useState } from 'react';
import type { ConsentBinding } from './AccountView';
import { ConsentErrorLine } from './ConsentErrorLine';

/**
 * 연계정보 이용 동의의 철회(팬미팅 때문에 본인확인한 계정에만 있다, ADR-0550). 동의는 본인확인을 시작할 때 받으므로 여기서는 끄기만 한다.
 * 철회한 뒤에도 줄을 남겨 결과를 알린다
 */
export function CiConsentRow({ binding }: { binding: ConsentBinding }) {
  const on = binding.board.values.CI_LINKAGE;
  const saving = binding.board.saving === 'CI_LINKAGE';
  const [shown, setShown] = useState(false);
  if (on && !shown) setShown(true);
  if (!on && !shown) return null;
  return (
    <div className="row between" style={{ gap: 12, alignItems: 'flex-start' }}>
      <span className="col grow" style={{ gap: 2 }}>
        <label className="li-title" htmlFor="sw-ci-consent">
          연계정보 이용 동의 <span className="t-sm muted">(선택)</span>
        </label>
        <span className="li-sub">철회하면 이 동의의 기록을 지웁니다. 본인확인 기록은 공연법에 따른 구매자 확인에도 쓰여 남고, 고객 문의나 회원 탈퇴로 지울 수 있습니다</span>
        {!on && !saving ? (
          <span className="li-sub" role="status">
            동의를 철회했습니다
          </span>
        ) : null}
        <ConsentErrorLine board={binding.board} kind="CI_LINKAGE" />
      </span>
      <input
        className="sw"
        type="checkbox"
        role="switch"
        id="sw-ci-consent"
        checked={on}
        disabled={binding.disabled || saving || !on}
        aria-busy={saving || undefined}
        onChange={() => binding.onToggle('CI_LINKAGE', false)}
      />
    </div>
  );
}
