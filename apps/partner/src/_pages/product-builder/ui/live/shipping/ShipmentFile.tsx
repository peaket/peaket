'use client';
// 송장을 파일로 여러 건 등록한다(openapi createPartnerMerchShipmentImport). 보내기 전에 파일을 읽어 확인하고(model/shipment-file.ts),
// 답을 잃어 같은 내용을 다시 보내면 처음 멱등 키를 써서 처음 결과를 받는다.
import { useRef, useState } from 'react';
import { importShipments, type MerchOrderItem, type ShipmentImportResult } from '@/shared/api/partner-live';
import { saveBlob } from '@/shared/lib/save-blob';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { SHIPMENT_FILE_HEAD, awaitingShipment, importFailureText, readShipmentFile, rowFailureText, shipmentTemplate, shipmentUpload } from '../../../model/shipment-file';
import { CARRIERS } from '../../../model/shipping-live';

const n = (v: number) => v.toLocaleString('ko-KR');
/** 처음에 펴 둘 실패한 줄 수 */
const FAILED_ROWS_SHOWN = 10;

interface PickedFile {
  name: string;
  text: string;
  rowCount: number;
}

export interface ShipmentFileProps {
  /** 지금 화면의 목록. 양식에 채운다 */
  items: readonly MerchOrderItem[];
  /** 아직 불러오지 않은 주문이 더 있는가 */
  hasMore: boolean;
  onApplied: () => void;
}

export function ShipmentFile({ items, hasMore, onApplied }: ShipmentFileProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<ShipmentImportResult | null>(null);
  const keys = useAttemptKeys();
  const { isSending, send } = useSending();
  const inputRef = useRef<HTMLInputElement>(null);
  /** 마지막으로 고른 차례. 먼저 고른 파일이 늦게 읽히면 버린다 */
  const lastPick = useRef(0);

  async function pick(picked: File) {
    const turn = ++lastPick.current;
    setFile(null);
    setProblem(null);
    const read = await readShipmentFile(picked).catch(() => ({ ok: false, reason: '파일을 읽지 못했습니다. 파일을 다시 골라 주세요.' }) as const);
    if (turn !== lastPick.current) return;
    if (read.ok) setFile({ name: picked.name, text: read.text, rowCount: read.rowCount });
    else setProblem(read.reason);
  }

  async function upload({ text }: PickedFile) {
    setProblem(null);
    setResult(null);
    try {
      const answer = await keys.send('import', text, (key) => importShipments(shipmentUpload(text), key));
      setResult(answer);
      setFile(null);
      if (answer.appliedCount > 0) onApplied();
    } catch (e) {
      setProblem(importFailureText(e));
    }
  }

  return (
    <>
      <div className="row between wrap" style={{ gap: 12 }}>
        <span className="t-sm">송장이 많으면 파일로 한꺼번에 올립니다</span>
        <button className="btn btn-outline btn-sm" type="button" aria-expanded={isOpen} aria-controls="ship-file" onClick={() => setIsOpen((v) => !v)}>
          <i className="ic ic-upload" aria-hidden="true" />
          파일로 여러 건 등록
        </button>
      </div>
      <div id="ship-file" className="col" style={{ gap: 14 }}>
        {isOpen ? (
          <>
            <FileGuide items={items} hasMore={hasMore} />
            <div className="row wrap" style={{ gap: 8, position: 'relative' }}>
              <input
                ref={inputRef}
                className="sr-only"
                type="file"
                accept=".csv,text/csv"
                aria-label="송장 파일"
                tabIndex={-1}
                disabled={isSending}
                onChange={(e) => {
                  const picked = e.target.files?.[0];
                  // 비워 두어야 고친 같은 파일을 다시 골라도 알 수 있다
                  e.target.value = '';
                  if (picked) void pick(picked);
                }}
              />
              <button className="btn btn-outline" type="button" disabled={isSending} onClick={() => inputRef.current?.click()}>
                파일 고르기
              </button>
              <button className="btn btn-primary" type="button" disabled={file === null || isSending} aria-busy={isSending} onClick={() => file && void send(() => upload(file))}>
                {isSending ? <span className="spinner" aria-hidden="true" /> : null}
                파일 등록하기
              </button>
            </div>
            <p className="t-sm" style={{ overflowWrap: 'anywhere' }}>
              {file ? `${file.name} · 송장 ${n(file.rowCount)}건` : '고른 파일이 없습니다'}
            </p>
            {problem ? (
              <div className="banner banner-danger" role="alert">
                <i className="ic ic-alert-circle" aria-hidden="true" />
                <div className="banner-body">{problem}</div>
              </div>
            ) : null}
            {result ? <ImportResult result={result} /> : null}
          </>
        ) : null}
      </div>
    </>
  );
}

function FileGuide({ items, hasMore }: Pick<ShipmentFileProps, 'items' | 'hasMore'>) {
  const awaiting = awaitingShipment(items);
  return (
    <div className="card-flat pad col t-sm" style={{ gap: 8 }}>
      <p style={{ overflowWrap: 'anywhere' }}>
        첫 줄이 <span className="mono">{SHIPMENT_FILE_HEAD}</span>인 CSV 파일입니다. 차례로 항목 번호, 택배사 코드, 송장 번호이고 한 번에 5,000행, 5MB까지 올립니다.
      </p>
      <p>
        양식에는 위 목록의 배송 준비 중인 택배 {n(awaiting.length)}건의 항목 번호와 주문 번호가 채워집니다.{hasMore ? ' 목록이 더 있으면 [ 더 보기 ]로 불러온 뒤 내려받아 주세요.' : null} 보낸 주문의 줄에만 택배사 코드와 송장 번호를
        적으면 되고, 비워 둔 줄은 건너뜁니다. 받는 분의 정보는 들어가지 않습니다.
      </p>
      <p>항목 번호는 배송 명단에도 있습니다. 송장 번호가 엑셀에서 1.23E+11처럼 바뀌면 칸의 서식을 텍스트로 바꿔 주세요.</p>
      <ul className="row wrap" style={{ gap: '4px 16px' }} aria-label="택배사 코드">
        {CARRIERS.map((c) => (
          <li key={c.code}>
            <span className="mono fw-b">{c.code}</span> {c.label}
          </li>
        ))}
      </ul>
      <button className="btn btn-ghost btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => saveBlob(new Blob([shipmentTemplate(awaiting)], { type: 'text/csv' }), '송장 양식.csv')}>
        <i className="ic ic-download" aria-hidden="true" />
        양식 내려받기
      </button>
    </div>
  );
}

function ImportResult({ result }: { result: ShipmentImportResult }) {
  const [isWhole, setIsWhole] = useState(false);
  const failed = result.failedRows;
  const rows = isWhole ? failed : failed.slice(0, FAILED_ROWS_SHOWN);
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className={failed.length === 0 ? 'banner banner-success' : 'banner banner-warning'} role="status">
        <i className={failed.length === 0 ? 'ic ic-check-circle' : 'ic ic-alert-circle'} aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">
            전체 {n(result.totalRows)}건 · 반영 {n(result.appliedCount)}건 · 실패 {n(failed.length)}건
          </span>
          {failed.length > 0 ? '실패한 줄만 고쳐 새 파일로 다시 올려 주세요. 반영된 줄은 다시 올리지 않아도 됩니다.' : null}
        </div>
      </div>
      {failed.length > 0 ? (
        <div className="table-wrap" role="region" aria-label="실패한 줄" tabIndex={0} style={{ maxHeight: 360, overflow: 'auto' }}>
          <table className="table dense">
            <caption className="sr-only">실패한 줄의 번호, 항목 번호, 까닭</caption>
            <thead>
              <tr>
                <th scope="col">줄</th>
                <th scope="col">항목 번호</th>
                <th scope="col">까닭</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.row}>
                  <td className="nowrap">{r.row}번째 줄</td>
                  <td className="mono t-xs" style={{ overflowWrap: 'anywhere' }}>
                    {r.itemId ?? '읽지 못함'}
                  </td>
                  <td className="t-sm">{rowFailureText(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {rows.length < failed.length ? (
        <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setIsWhole(true)}>
          실패한 줄 모두 보기({n(failed.length)}줄)
        </button>
      ) : null}
    </div>
  );
}
