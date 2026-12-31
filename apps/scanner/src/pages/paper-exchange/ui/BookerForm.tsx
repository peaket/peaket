// 예매번호와 예매자 정보를 적는 칸. 서버가 견주고 맞는지만 알려 준다.
import { type FormEvent, useState } from "react";
import type { BookerInput } from "../../../features/paper-exchange";

export interface BookerFormProps {
  isLocked: boolean;
  onFind(input: BookerInput): void;
}

const EMPTY: BookerInput = { bookingNumber: "", name: "", phoneLast4: "" };

export function BookerForm({ isLocked, onFind }: BookerFormProps) {
  const [input, setInput] = useState(EMPTY);
  const change = (patch: Partial<BookerInput>) => setInput((now) => ({ ...now, ...patch }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onFind(input);
  };

  return (
    <form className="card col" style={{ padding: 16, gap: 14, maxWidth: 560 }} onSubmit={submit} autoComplete="off">
      <div className="field">
        <label className="label" htmlFor="pe-booking">
          예매번호(숫자 13자리)
        </label>
        <input className="input num" id="pe-booking" inputMode="numeric" maxLength={17} value={input.bookingNumber} onChange={(e) => change({ bookingNumber: e.target.value })} />
      </div>
      <div className="field">
        <label className="label" htmlFor="pe-name">
          신분증에 적힌 이름
        </label>
        <input className="input" id="pe-name" maxLength={50} value={input.name} onChange={(e) => change({ name: e.target.value })} />
      </div>
      <div className="field">
        <label className="label" htmlFor="pe-phone">
          예매할 때 쓴 휴대폰 번호의 뒤 네 자리
        </label>
        <input className="input num" id="pe-phone" inputMode="numeric" maxLength={4} value={input.phoneLast4} onChange={(e) => change({ phoneLast4: e.target.value })} />
      </div>
      <button className="btn btn-primary btn-lg" type="submit" disabled={isLocked}>
        예매 찾기
      </button>
    </form>
  );
}
