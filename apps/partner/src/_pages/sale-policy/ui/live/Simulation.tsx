'use client';
// SCR-024 시뮬레이션(d5 §6.7). 서버와 같은 평가 함수에 지금 목록의 규칙(저장하지 않은 것 포함)을 넣어 본다.
// 평가 함수는 한도만 돌려주므로 매수가 한도를 넘는지는 여기서 견준다.
import '@peaket/validation/zod-browser';
import { useState } from 'react';
import { evaluateSalePolicy, type DenyReason, type SalePolicyRule } from '@peaket/validation/sale-policy';
import { Select } from '@peaket/ds/Select';
import { TextField } from '@peaket/ds/TextField';
import { kstStamp } from '@/shared/lib/kst';
import type { EligibilityList } from '../../model/api';
import type { PolicyReference } from '../../model/reference';

const DENY_TEXT: Record<DenyReason, string> = {
  PRESALE_ONLY: '선예매 기간이라 명단에 있는 사람만 살 수 있습니다',
  GRADE_NOT_ON_SALE: '판매하지 않는 등급입니다',
};

export interface SimulationProps {
  rules: readonly SalePolicyRule[];
  /** 회차나 등급을 읽지 못했거나 읽는 중이면 null */
  reference: PolicyReference | null;
  lists: readonly EligibilityList[];
}

export function Simulation({ rules, reference, lists }: SimulationProps) {
  return (
    <section className="card pad col max-md:hidden" style={{ gap: 12 }} aria-labelledby="h-live-sim" role="region">
      <h2 className="t-md fw-b" id="h-live-sim">
        시뮬레이션
      </h2>
      {reference === null ? (
        <p className="t-sm muted">회차와 좌석맵의 등급을 읽은 뒤에 볼 수 있습니다</p>
      ) : reference.tiers.length === 0 || reference.rounds.length === 0 ? (
        <p className="t-sm muted">회차와 좌석맵이 있어야 볼 수 있습니다</p>
      ) : (
        <Trial rules={rules} reference={reference} lists={lists} />
      )}
    </section>
  );
}

function Trial({ rules, reference, lists }: SimulationProps & { reference: PolicyReference }) {
  const [grade, setGrade] = useState('');
  const [round, setRound] = useState('');
  const [list, setList] = useState('');
  const [quantity, setQuantity] = useState('2');
  // 고르지 않았거나 다시 읽어 없어진 값이면 첫 것을 쓴다
  const tier = reference.tiers.find((x) => x.tierId === grade) ?? reference.tiers[0]!;
  const event = reference.rounds.find((x) => x.eventId === round) ?? reference.rounds[0]!;
  const buyerList = lists.find((x) => x.key === list)?.key ?? '';

  const verdict = (): string => {
    const count = Number(quantity);
    if (!Number.isInteger(count) || count < 1) return '매수를 1 이상의 정수로 적어 주세요';
    const facts = { at: new Date(), round: event.eventId, grade: tier.tierId, quantity: count, lists: buyerList === '' ? [] : [buyerList] };
    const decision = evaluateSalePolicy(rules, facts, event.perPersonLimit);
    if (!decision.allowed) return `거부 · ${DENY_TEXT[decision.reason]}`;
    if (count > decision.limit) return `거부 · 1인 ${decision.limit}매까지 살 수 있습니다`;
    return `허용 · 1인 ${decision.limit}매까지`;
  };

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Select
          id="sim-round"
          label="회차"
          size="sm"
          value={event.eventId}
          onChange={(e) => setRound(e.target.value)}
          options={reference.rounds.map((x) => ({ value: x.eventId, label: `${kstStamp(x.startsAt)}${x.status === 'CANCELLED' ? ' · 취소됨' : ''}` }))}
        />
        <Select
          id="sim-grade"
          label="좌석 등급"
          size="sm"
          value={tier.tierId}
          onChange={(e) => setGrade(e.target.value)}
          options={reference.tiers.map((x) => ({ value: x.tierId, label: x.name }))}
        />
        <Select
          id="sim-list"
          label="구매자의 명단"
          size="sm"
          value={buyerList}
          onChange={(e) => setList(e.target.value)}
          options={[{ value: '', label: '명단에 없는 사람' }, ...lists.map((x) => ({ value: x.key, label: x.name }))]}
        />
        <TextField id="sim-quantity" label="매수" size="sm" type="number" min={1} max={10} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
      </div>
      <p className="t-sm fw-b" role="status">
        {verdict()}
      </p>
      <p className="t-xs muted">지금 산다고 볼 때의 결과입니다. 저장하지 않은 규칙도 함께 봅니다.</p>
    </>
  );
}
