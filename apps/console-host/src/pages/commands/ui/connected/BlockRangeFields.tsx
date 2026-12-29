// 명령 4의 대역 칸. 적는 도중에 틀렸다고 하지 않게, 칸을 떠난 뒤부터 고칠 것을 보인다.
import { useState } from 'react';
import { asnProblems, cidrProblems } from '../../model/block-list';

/** 한 번에 보이는 고칠 것의 수 */
const SHOWN = 3;

function Problems({ id, problems }: { id: string; problems: readonly string[] }) {
  return (
    <div id={id} role="alert">
      {problems.slice(0, SHOWN).map((text) => (
        <p className="error-msg" key={text}>
          {text}
        </p>
      ))}
      {problems.length > SHOWN ? <p className="error-msg">그 밖에 {problems.length - SHOWN}개를 더 고쳐야 합니다</p> : null}
    </div>
  );
}

export interface BlockRangeFieldsProps {
  cidrsText: string;
  asnsText: string;
  onChange(next: { cidrsText: string } | { asnsText: string }): void;
}

export function BlockRangeFields({ cidrsText, asnsText, onChange }: BlockRangeFieldsProps) {
  const [left, setLeft] = useState({ cidrs: false, asns: false });
  const cidrErrors = left.cidrs ? cidrProblems(cidrsText) : [];
  const asnErrors = left.asns ? asnProblems(asnsText) : [];
  return (
    <>
      <div className="field">
        <label className="label" htmlFor="cmd-cidrs">
          차단할 IP 대역(CIDR)
        </label>
        <textarea
          id="cmd-cidrs"
          className={`textarea mono${cidrErrors.length > 0 ? ' is-error' : ''}`}
          rows={2}
          placeholder="예: 203.0.113.0/24"
          spellCheck={false}
          value={cidrsText}
          aria-invalid={cidrErrors.length > 0 || undefined}
          aria-describedby={cidrErrors.length > 0 ? 'cmd-cidrs-error' : undefined}
          onChange={(e) => onChange({ cidrsText: e.currentTarget.value })}
          onBlur={() => setLeft((prev) => ({ ...prev, cidrs: true }))}
        />
        {cidrErrors.length > 0 ? <Problems id="cmd-cidrs-error" problems={cidrErrors} /> : null}
      </div>
      <div className="field">
        <label className="label" htmlFor="cmd-asns">
          차단할 통신망 번호(ASN)
        </label>
        <input
          id="cmd-asns"
          className={`input mono${asnErrors.length > 0 ? ' is-error' : ''}`}
          placeholder="예: 64500"
          spellCheck={false}
          value={asnsText}
          aria-invalid={asnErrors.length > 0 || undefined}
          aria-describedby={asnErrors.length > 0 ? 'cmd-asns-error cmd-ranges-hint' : 'cmd-ranges-hint'}
          onChange={(e) => onChange({ asnsText: e.currentTarget.value })}
          onBlur={() => setLeft((prev) => ({ ...prev, asns: true }))}
        />
        {asnErrors.length > 0 ? <Problems id="cmd-asns-error" problems={asnErrors} /> : null}
        <span className="hint" id="cmd-ranges-hint">
          둘 중 하나만 적어도 됩니다. 여럿이면 쉼표나 줄바꿈으로 나눕니다. 통신망 번호나 넓은 대역(IPv4 /16, IPv6 /48보다 넓음)이 있으면 2인 승인입니다.
        </span>
      </div>
    </>
  );
}
