'use client';
// 송장 스캔 등록(SCR-023, d5 §6.6, ADR-0649). 주문서와 송장의 바코드를 차례로 찍는다. 규칙은 use-scan-desk.ts에 있다.
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { CARRIERS, carrierLabel, itemText, recipientText } from '../../../model/shipping-live';
import { NoticeBanner } from '../NoticeBanner';
import { useScanDesk, type OpenBox, type RegisteredBox, type ScanDeskState } from './use-scan-desk';

/** 방금 등록한 상자를 보이는 수. 더 앞의 것은 위의 목록에서 본다 */
const REGISTERED_SHOWN = 20;

export function ScanDesk({ onRegistered }: { onRegistered: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const desk = useScanDesk({ onRegistered });
  return (
    <>
      <div className="row between wrap" style={{ gap: 12 }}>
        <span className="t-sm">주문서와 송장의 바코드를 차례로 찍어 이어서 등록합니다</span>
        <button className="btn btn-primary btn-sm" type="button" aria-expanded={isOpen} aria-controls="scan-desk" onClick={() => setIsOpen((v) => !v)}>
          <i className="ic ic-qr" aria-hidden="true" />
          바코드로 등록
        </button>
      </div>
      <div id="scan-desk">{isOpen ? <ScanPanel desk={desk} /> : null}</div>
    </>
  );
}

function ScanPanel({ desk }: { desk: ScanDeskState }) {
  const { box, sentOrder, usedTrackingNo } = desk;
  const [text, setText] = useState('');
  const [isAimed, setIsAimed] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const aim = () => scanRef.current?.focus();
  useEffect(aim, []);

  return (
    <div className="col" style={{ gap: 14 }}>
      <form
        className="row wrap"
        style={{ gap: 12, alignItems: 'flex-end' }}
        aria-label="송장 스캔"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          desk.scan(text);
          setText('');
          aim();
        }}
      >
        <div className="field" style={{ width: 180 }}>
          <label className="label" htmlFor="scan-carrier">
            택배사
          </label>
          <div className="input-group input-group-sm">
            <select id="scan-carrier" value={desk.carrier} onChange={(e) => desk.setCarrier(e.target.value)}>
              <option value="">택배사 고르기</option>
              {CARRIERS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
            <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
          </div>
        </div>
        <div className="field grow">
          <label className="label" htmlFor="scan-code">
            {box === null ? '1. 주문서의 주문 번호' : '2. 송장 번호'}
          </label>
          {/* 처리하는 동안에도 칸을 막지 않는다. 그사이 찍은 것은 차례로 처리한다 */}
          <input
            className="input input-sm"
            id="scan-code"
            ref={scanRef}
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={() => setIsAimed(true)}
            onBlur={() => setIsAimed(false)}
            aria-describedby="scan-code-h"
          />
        </div>
        <button className="btn btn-outline btn-sm" type="submit">
          넣기
        </button>
      </form>
      <p className="hint" id="scan-code-h">
        {isAimed ? '지금 찍을 수 있습니다. 스캐너가 없으면 번호를 적고 Enter를 누릅니다.' : '찍을 칸에 커서가 없습니다. 위의 칸을 누른 뒤 찍어 주세요.'}
      </p>
      {box === null ? null : <PackingBox box={box} onToggle={desk.toggle} onDone={aim} />}
      <NoticeBanner notice={desk.notice} />
      {usedTrackingNo === null ? null : (
        <button
          className="btn btn-outline btn-sm"
          type="button"
          style={{ alignSelf: 'flex-start' }}
          onClick={() => {
            desk.registerSharedBox(usedTrackingNo);
            aim();
          }}
        >
          한 상자에 함께 보냈습니다
        </button>
      )}
      {sentOrder === null ? null : (
        <FixButton
          orderNumber={sentOrder}
          onClick={() => {
            desk.fix(sentOrder);
            aim();
          }}
        />
      )}
      {desk.leftovers.length > 0 ? (
        <p className="t-sm">
          <span className="fw-b">다시 찍을 주문 {desk.leftovers.length}건</span> <span className="mono">{desk.leftovers.join(', ')}</span>
        </p>
      ) : null}
      <RegisteredList
        registered={desk.registered}
        isBusy={desk.isBusy}
        onFix={(r) => {
          desk.fix(r.orderNumber, r.items);
          aim();
        }}
      />
    </div>
  );
}

function PackingBox({ box, onToggle, onDone }: { box: OpenBox; onToggle: (itemId: string) => void; onDone: () => void }) {
  /** 마우스로 고르면 바로 이어 찍게 칸으로 돌아간다. 키보드로 고르는 사람의 초점은 옮기지 않는다 */
  const backToScan = (e: MouseEvent) => {
    if (e.detail > 0) onDone();
  };
  return (
    <div className="card-flat pad col" style={{ gap: 10, minWidth: 0 }} role="group" aria-labelledby="scan-box">
      <p className="fw-b" id="scan-box">
        {box.isFix ? '송장을 바꿀 주문' : '송장을 기다리는 주문'} <span className="mono">{box.orderNumber}</span>
      </p>
      <p className="t-sm muted">{recipientText(box.items[0]!)}</p>
      {box.items.map((item) => (
        <label className="check-row t-sm" key={item.itemId}>
          <input className="cb" type="checkbox" checked={box.chosen.has(item.itemId)} onChange={() => onToggle(item.itemId)} onClick={backToScan} />
          {itemText(item)}
        </label>
      ))}
      {box.items.length > 1 && !box.isFix ? <p className="t-xs muted">나눠 보내면 이 상자에 없는 상품을 빼고 송장을 찍습니다. 그다음 주문서를 다시 찍으면 남은 상품이 나옵니다.</p> : null}
    </div>
  );
}

function FixButton({ orderNumber, isBusy = false, onClick }: { orderNumber: string; isBusy?: boolean; onClick: () => void }) {
  return (
    <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} disabled={isBusy} aria-label={`${orderNumber} 송장 고치기`} onClick={onClick}>
      송장 고치기
    </button>
  );
}

function RegisteredList({ registered, isBusy, onFix }: { registered: readonly RegisteredBox[]; isBusy: boolean; onFix: (box: RegisteredBox) => void }) {
  if (registered.length === 0) return null;
  return (
    <div className="col" style={{ gap: 8 }}>
      <h4 className="t-sm fw-b">방금 등록한 송장 {registered.length.toLocaleString('ko-KR')}건</h4>
      <ul className="col" style={{ gap: 8 }} aria-label="방금 등록한 송장">
        {registered.slice(0, REGISTERED_SHOWN).map((r) => (
          <li className="row between wrap t-sm" style={{ gap: 8 }} key={`${r.orderNumber} ${r.items[0]!.itemId}`}>
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <span className="mono fw-b">{r.orderNumber}</span> · {carrierLabel(r.carrier)} <span className="mono">{r.trackingNo}</span>
              <br />
              <span className="muted">{r.items.map(itemText).join(', ')}</span>
            </span>
            <FixButton orderNumber={r.orderNumber} isBusy={isBusy} onClick={() => onFix(r)} />
          </li>
        ))}
      </ul>
      {registered.length > REGISTERED_SHOWN ? <p className="t-xs muted">가까운 {REGISTERED_SHOWN}건만 보입니다. 나머지는 위의 목록에서 봅니다.</p> : null}
    </div>
  );
}
