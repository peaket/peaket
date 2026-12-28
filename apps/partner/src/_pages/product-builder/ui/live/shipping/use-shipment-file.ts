'use client';
// 송장 파일 등록의 상태(openapi createPartnerMerchShipmentImportPreview·createPartnerMerchShipmentImport, ADR-0649).
// 파일을 고르거나 열을 바꾸면 서버가 먼저 보고, 그 답이 온 것만 등록할 수 있다. 답을 잃어 같은 내용을 다시 보내면 처음 멱등 키를 쓴다.
import { useRef, useState } from 'react';
import { importShipments, previewShipments, type ShipmentImportResult } from '@/shared/api/partner-live';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import type { CourierSheet, ShipmentColumns } from '../../../model/shipment-columns';
import { courierUpload, importFailureText, previewFailureText, readShipmentFile, shipmentUploadFile, type ShipmentUpload, type Uploadable } from '../../../model/shipment-file';

/** 고른 택배사 파일과 사람이 고른 열 */
export interface CourierDraft {
  sheet: CourierSheet;
  columns: ShipmentColumns;
  carrier: string;
}

interface Picked {
  name: string;
  /** 항목 번호로 적은 파일이면 null. 고를 열이 없다 */
  courier: CourierDraft | null;
  upload: ShipmentUpload | null;
  /** 서버가 미리 본 답. 이것이 있어야 등록할 수 있다 */
  preview: ShipmentImportResult | null;
}

export interface ImportOutcome {
  upload: ShipmentUpload;
  result: ShipmentImportResult;
}

export function useShipmentFile({ onApplied }: { onApplied: () => void }) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const keys = useAttemptKeys();
  const { isSending, send } = useSending();
  /** 마지막으로 고른 차례. 먼저 고른 파일이나 열의 답이 늦게 오면 버린다 */
  const lastTurn = useRef(0);

  async function pick(file: File) {
    const turn = ++lastTurn.current;
    setPicked(null);
    setProblem(null);
    setIsChecking(false);
    const read = await readShipmentFile(file).catch(() => ({ ok: false, reason: '파일을 읽지 못했습니다. 파일을 다시 골라 주세요.' }) as const);
    if (turn !== lastTurn.current) return;
    if (!read.ok) {
      setProblem(read.reason);
      return;
    }
    if (read.kind === 'items') await check({ name: file.name, courier: null }, { ok: true, upload: read.upload });
    else await choose(file.name, { sheet: read.sheet, columns: read.sheet.guessed, carrier: '' });
  }

  const choose = (name: string, courier: CourierDraft) => check({ name, courier }, courierUpload(courier.sheet, courier.columns, courier.carrier));

  async function check(file: Pick<Picked, 'name' | 'courier'>, uploadable: Uploadable) {
    const turn = ++lastTurn.current;
    const upload = uploadable.ok ? uploadable.upload : null;
    setOutcome(null);
    setPicked({ ...file, upload, preview: null });
    setProblem(uploadable.ok ? null : uploadable.reason);
    // 모두 파일만 보고 걸러졌으면 물을 것이 없다
    const isWorthAsking = upload !== null && upload.count > 0;
    setIsChecking(isWorthAsking);
    if (!isWorthAsking) return;
    try {
      const preview = await previewShipments(shipmentUploadFile(upload.text));
      if (turn === lastTurn.current) setPicked({ ...file, upload, preview });
    } catch (e) {
      if (turn === lastTurn.current) setProblem(previewFailureText(e));
    } finally {
      if (turn === lastTurn.current) setIsChecking(false);
    }
  }

  async function register(upload: ShipmentUpload) {
    setProblem(null);
    setOutcome(null);
    try {
      const result = await keys.send('import', upload.text, (key) => importShipments(shipmentUploadFile(upload.text), key));
      setOutcome({ upload, result });
      setPicked(null);
      if (result.appliedCount > 0) onApplied();
    } catch (e) {
      setProblem(importFailureText(e));
    }
  }

  const upload = picked?.upload ?? null;
  const canRegister = upload !== null && (picked?.preview?.appliedCount ?? 0) > 0;
  return {
    picked,
    problem,
    outcome,
    isChecking,
    isSending,
    canRegister,
    /** 미리 보기의 답을 듣지 못했다 */
    canCheckAgain: upload !== null && upload.count > 0 && picked?.preview === null && !isChecking,
    pick,
    changeCourier: (change: Partial<Pick<CourierDraft, 'columns' | 'carrier'>>) => {
      if (picked?.courier) void choose(picked.name, { ...picked.courier, ...change });
    },
    checkAgain: () => {
      if (picked !== null && upload !== null) void check(picked, { ok: true, upload });
    },
    register: () => {
      if (canRegister) void send(() => register(upload));
    },
  };
}
