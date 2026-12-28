'use client';
// 택배사가 준 파일로 송장을 여러 건 등록한다(SCR-023, d5 §6.6, ADR-0649). 상태는 use-shipment-file.ts, 파일을 읽는 규칙은 model/shipment-*.ts에 있다.
import { useRef, useState } from 'react';
import type { MerchOrderItem, ShipmentImportResult } from '@/shared/api/partner-live';
import { saveBlob } from '@/shared/lib/save-blob';
import type { RowProblem, ShipmentColumns } from '../../../model/shipment-columns';
import { awaitingShipment, problemsOf, shipmentTemplate, type ShipmentUpload } from '../../../model/shipment-file';
import { CARRIERS } from '../../../model/shipping-live';
import { useShipmentFile, type CourierDraft, type ImportOutcome } from './use-shipment-file';

const n = (v: number) => v.toLocaleString('ko-KR');
/** 처음에 펴 둘 안 되는 줄 수 */
const PROBLEMS_SHOWN = 10;
/** 한 칸에 적을 줄 번호의 수. 한 주문이 여러 줄이면 앞의 것만 적는다 */
const LINES_SHOWN = 3;

export interface ShipmentFileProps {
  /** 지금 화면의 목록. 양식에 채운다 */
  items: readonly MerchOrderItem[];
  /** 아직 불러오지 않은 주문이 더 있는가 */
  hasMore: boolean;
  onApplied: () => void;
}

export function ShipmentFile({ items, hasMore, onApplied }: ShipmentFileProps) {
  const [isOpen, setIsOpen] = useState(false);
  const file = useShipmentFile({ onApplied });
  const { picked, isChecking, isSending } = file;
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <div className="row between wrap" style={{ gap: 12 }}>
        <span className="t-sm">택배사 프로그램이 준 파일을 그대로 올립니다</span>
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
                accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="송장 파일"
                tabIndex={-1}
                disabled={isSending}
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  // 비워 두어야 고친 같은 파일을 다시 골라도 알 수 있다
                  e.target.value = '';
                  if (chosen) void file.pick(chosen);
                }}
              />
              <button className="btn btn-outline" type="button" disabled={isSending} onClick={() => inputRef.current?.click()}>
                파일 고르기
              </button>
              <button className="btn btn-primary" type="button" disabled={!file.canRegister || isSending} aria-busy={isSending} onClick={file.register}>
                {isSending ? <span className="spinner" aria-hidden="true" /> : null}
                파일 등록하기
              </button>
            </div>
            <p className="t-sm" style={{ overflowWrap: 'anywhere' }}>
              {picked ? picked.name : '고른 파일이 없습니다'}
            </p>
            {picked?.courier ? <ColumnPicker courier={picked.courier} isDisabled={isSending} onChange={file.changeCourier} /> : null}
            {isChecking ? (
              <p className="t-sm" role="status">
                주문과 맞는지 확인하는 중입니다.
              </p>
            ) : null}
            {file.problem ? (
              <div className="banner banner-danger" role="alert">
                <i className="ic ic-alert-circle" aria-hidden="true" />
                <div className="banner-body">{file.problem}</div>
              </div>
            ) : null}
            {file.canCheckAgain ? (
              <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={file.checkAgain}>
                다시 확인하기
              </button>
            ) : null}
            {picked?.upload && !file.canCheckAgain && !isChecking ? <FileCheck upload={picked.upload} preview={picked.preview} /> : null}
            {file.outcome ? <ImportSummary outcome={file.outcome} /> : null}
          </>
        ) : null}
      </div>
    </>
  );
}

function FileGuide({ items, hasMore }: Pick<ShipmentFileProps, 'items' | 'hasMore'>) {
  const awaiting = awaitingShipment(items);
  const orderCount = new Set(awaiting.map((item) => item.orderNumber)).size;
  return (
    <div className="card-flat pad col t-sm" style={{ gap: 8 }}>
      <p>
        주문 번호와 운송장 번호가 든 엑셀(xlsx)이나 CSV 파일이면 고치지 않고 올립니다. 한 번에 주문 5,000건, 5MB까지입니다. 배송 명단의 주문번호 칸을 택배사 프로그램에 함께 넣으면 돌려받는 파일에도 들어 있습니다.
      </p>
      <p>파일은 이 브라우저에서 읽고 주문 번호, 택배사, 운송장 번호만 보냅니다. 받는 분의 이름과 주소는 보내지 않습니다.</p>
      <p>
        택배사 파일이 없으면 양식에 적습니다. 위 목록의 배송 준비 중인 주문 {n(orderCount)}건이 채워집니다.{hasMore ? ' 목록이 더 있으면 [ 더 보기 ]로 불러온 뒤 내려받아 주세요.' : null} 송장을 비워 둔 줄은 건너뜁니다. 받는 택배사: {CARRIERS.map((c) => c.label).join(', ')}.
      </p>
      <button className="btn btn-ghost btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => saveBlob(new Blob([shipmentTemplate(awaiting)], { type: 'text/csv' }), '송장 양식.csv')}>
        <i className="ic ic-download" aria-hidden="true" />
        양식 내려받기
      </button>
    </div>
  );
}

function ColumnPicker({ courier, isDisabled, onChange }: { courier: CourierDraft; isDisabled: boolean; onChange: (change: Partial<Pick<CourierDraft, 'columns' | 'carrier'>>) => void }) {
  const { sheet, columns, carrier } = courier;
  const columnOptions = sheet.columnNames.map((label, i) => ({ value: String(i), label }));
  const changeColumn = (change: Partial<ShipmentColumns>) => onChange({ columns: { ...columns, ...change } });
  const toColumn = (value: string) => (value === '' ? null : Number(value));
  return (
    <div className="grid gap-3 md:grid-cols-2" role="group" aria-label="파일의 열">
      <PickerField id="sf-order" label="주문 번호 열" value={String(columns.order)} options={columnOptions} isDisabled={isDisabled} onChange={(v) => changeColumn({ order: Number(v) })} />
      <PickerField id="sf-tracking" label="운송장 번호 열" value={String(columns.tracking ?? '')} options={columnOptions} emptyLabel="열 고르기" isDisabled={isDisabled} onChange={(v) => changeColumn({ tracking: toColumn(v) })} />
      <PickerField id="sf-carrier" label="택배사 열" value={String(columns.carrier ?? '')} options={columnOptions} emptyLabel="파일에 없음" isDisabled={isDisabled} onChange={(v) => changeColumn({ carrier: toColumn(v) })} />
      <PickerField
        id="sf-file-carrier"
        label={columns.carrier === null ? '이 파일의 택배사' : '택배사가 빈 줄에 쓸 택배사'}
        value={carrier}
        options={CARRIERS.map((c) => ({ value: c.code, label: c.label }))}
        emptyLabel="택배사 고르기"
        isDisabled={isDisabled}
        onChange={(v) => onChange({ carrier: v })}
      />
    </div>
  );
}

interface PickerFieldProps {
  id: string;
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  /** 아직 고르지 않았을 때의 글. 없으면 늘 하나가 골라져 있다 */
  emptyLabel?: string;
  isDisabled: boolean;
  onChange: (value: string) => void;
}

function PickerField({ id, label, value, options, emptyLabel, isDisabled, onChange }: PickerFieldProps) {
  return (
    <div className="field" style={{ minWidth: 0 }}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className="input-group input-group-sm">
        <select id={id} style={{ width: '100%', minWidth: 0 }} value={value} disabled={isDisabled} onChange={(e) => onChange(e.target.value)}>
          {emptyLabel === undefined ? null : <option value="">{emptyLabel}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <i className="ic ic-chevron-down ic-16" aria-hidden="true" />
      </div>
    </div>
  );
}

/** 보내기 전에 본 것: 몇 건이 맞고 무엇이 안 맞는가. preview가 없으면 모두 파일만 보고 걸러진 것이다 */
function FileCheck({ upload, preview }: { upload: ShipmentUpload; preview: ShipmentImportResult | null }) {
  const problems = preview === null ? upload.problems : problemsOf(upload, preview);
  const fitCount = preview?.appliedCount ?? 0;
  const isAllFit = problems.length === 0;
  const { sharedTrackingNos, blankCount } = upload;
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className={isAllFit ? 'banner banner-info' : 'banner banner-warning'} role={fitCount === 0 ? 'alert' : 'status'}>
        <i className={isAllFit ? 'ic ic-check-circle' : 'ic ic-alert-circle'} aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">{fitCount === 0 ? '등록할 수 있는 송장이 없습니다' : `등록할 수 있는 송장 ${n(fitCount)}건`}</span>
          {isAllFit ? null : `안 맞는 것이 ${n(problems.length)}건 있습니다. `}
          {fitCount > 0 ? '아직 등록하지 않았습니다. [ 파일 등록하기 ]를 누르면 맞는 것만 등록합니다.' : null}
        </div>
      </div>
      {blankCount > 0 ? <p className="t-sm">운송장 번호가 비어 건너뛰는 줄이 {n(blankCount)}개 있습니다.</p> : null}
      {sharedTrackingNos.length > 0 ? (
        <p className="t-sm" style={{ overflowWrap: 'anywhere' }}>
          송장 하나에 주문 여러 건이 묶인 것이 {n(sharedTrackingNos.length)}개 있습니다. 한 상자에 함께 보낸 주문이 맞는지 확인해 주세요. <span className="mono">{sharedTrackingNos.slice(0, LINES_SHOWN).join(', ')}</span>
          {sharedTrackingNos.length > LINES_SHOWN ? ' 등' : null}
        </p>
      ) : null}
      <ProblemTable problems={problems} />
    </div>
  );
}

function ImportSummary({ outcome: { upload, result } }: { outcome: ImportOutcome }) {
  const problems = problemsOf(upload, result);
  const isAllDone = problems.length === 0;
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className={isAllDone ? 'banner banner-success' : 'banner banner-warning'} role="status">
        <i className={isAllDone ? 'ic ic-check-circle' : 'ic ic-alert-circle'} aria-hidden="true" />
        <div className="banner-body">
          <span className="banner-title">
            전체 {n(result.totalRows + upload.problems.length)}건 · 반영 {n(result.appliedCount)}건 · 실패 {n(problems.length)}건
          </span>
          {isAllDone ? null : '실패한 줄만 고쳐 다시 올려 주세요. 반영된 줄은 함께 올려도 두 번 등록되지 않습니다.'}
        </div>
      </div>
      <ProblemTable problems={problems} />
    </div>
  );
}

function ProblemTable({ problems }: { problems: readonly RowProblem[] }) {
  const [isWhole, setIsWhole] = useState(false);
  if (problems.length === 0) return null;
  const rows = isWhole ? problems : problems.slice(0, PROBLEMS_SHOWN);
  return (
    <>
      <div className="table-wrap" role="region" aria-label="안 되는 줄" tabIndex={0} style={{ maxHeight: 360, overflow: 'auto' }}>
        <table className="table dense">
          <caption className="sr-only">안 되는 줄의 번호, 주문 번호, 까닭</caption>
          <thead>
            <tr>
              <th scope="col">줄</th>
              <th scope="col">주문 번호</th>
              <th scope="col">까닭</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={`${p.lines[0]} ${p.name}`}>
                <td className="nowrap">{linesText(p.lines)}</td>
                <td className="mono t-xs" style={{ overflowWrap: 'anywhere' }}>
                  {p.name ?? '읽지 못함'}
                </td>
                <td className="t-sm">{p.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length < problems.length ? (
        <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setIsWhole(true)}>
          안 되는 줄 모두 보기({n(problems.length)}줄)
        </button>
      ) : null}
    </>
  );
}

function linesText(lines: readonly number[]): string {
  const shown = lines.slice(0, LINES_SHOWN).join(', ');
  return `${shown}번째 줄${lines.length > LINES_SHOWN ? ' 등' : ''}`;
}
