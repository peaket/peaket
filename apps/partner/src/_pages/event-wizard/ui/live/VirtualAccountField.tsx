// 가상계좌 허용(POL-014, SCR-021 2단계·등록 정보 고치기). 등록할 때는 모든 회차에, 고칠 때는 회차마다 정한다.
export interface VirtualAccountFieldProps {
  id: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function VirtualAccountField({ id, checked, disabled, onChange }: VirtualAccountFieldProps) {
  return (
    <div className="field">
      <label className="check-row" style={{ alignItems: 'center', minHeight: 40, fontSize: 14 }}>
        <input id={id} className="sw" type="checkbox" role="switch" aria-describedby={`${id}-h`} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        가상계좌 허용
      </label>
      <span className="hint" id={`${id}-h`}>
        입금을 기다리는 동안 좌석이 묶입니다. 판매 승인에서 대형 공연으로 정해지면 켜 두어도 가상계좌를 받지 않습니다
      </span>
    </div>
  );
}
