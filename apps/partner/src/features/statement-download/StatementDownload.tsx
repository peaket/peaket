'use client';
// 정산서 내려받기 버튼과 형식 고르기 창(SCR-027 회차 정산서, SCR-023 상품 정산서, ADR-0537). 휴대폰에서도 쓴다(d5 §3.9).
// 읽기만 하는 일이라 답을 잃어도 다시 누르면 된다.
import { useId, useState } from 'react';
import type { DownloadedFile, StatementFileFormat } from '@/shared/api/partner-live';
import { problemMessage } from '@/shared/api/problem';
import { saveBlob } from '@/shared/lib/save-blob';
import { useSending } from '@/shared/lib/use-sending';
import { Modal } from '@/shared/ui/Modal';

const FORMATS: readonly { value: StatementFileFormat; label: string }[] = [
  { value: 'XLSX', label: '엑셀(XLSX)' },
  { value: 'CSV', label: 'CSV' },
  { value: 'PDF', label: 'PDF' },
];

export interface StatementDownloadProps {
  /** 무엇의 정산서인가(예: '10/25(일) 18:00 KST 회차'). 창과 버튼의 이름에 쓴다 */
  subject: string;
  download: (format: StatementFileFormat) => Promise<DownloadedFile>;
  className?: string;
}

export function StatementDownload({ subject, download, className = 'btn btn-outline btn-sm' }: StatementDownloadProps) {
  const id = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [format, setFormat] = useState<StatementFileFormat>('XLSX');
  const [error, setError] = useState<string | null>(null);
  const { isSending, send } = useSending();

  async function submit() {
    setError(null);
    try {
      const file = await download(format);
      saveBlob(file.blob, file.filename);
      setIsOpen(false);
    } catch (e) {
      setError(problemMessage(e, '정산서를 내려받지 못했습니다. 잠시 뒤 다시 시도해 주세요.'));
    }
  }

  return (
    <>
      <button
        className={className}
        type="button"
        aria-haspopup="dialog"
        aria-label={`${subject} 정산서 내려받기`}
        onClick={() => {
          setError(null);
          setIsOpen(true);
        }}
      >
        <i className="ic ic-download" aria-hidden="true" />
        내려받기
      </button>
      {isOpen ? (
        <Modal id={`${id}-statement`} defaultOpen labelledBy={`${id}-t`} describedBy={`${id}-d`} persistent={isSending} onClose={() => setIsOpen(false)}>
          <h2 className="dialog-title" id={`${id}-t`}>
            정산서 내려받기
          </h2>
          <p className="t-sm muted" id={`${id}-d`}>
            {subject} · 금액 항목과 상태, 지급 예정일을 담습니다. 구매자 정보는 들어가지 않습니다.
          </p>
          {error ? (
            <div className="banner banner-danger" role="alert">
              <i className="ic ic-alert-circle" aria-hidden="true" />
              <div className="banner-body">{error}</div>
            </div>
          ) : null}
          <fieldset className="col" style={{ gap: 8 }}>
            <legend className="label" style={{ marginBottom: 8 }}>
              파일 형식
            </legend>
            {FORMATS.map((f) => (
              <label key={f.value} className="check-row">
                <input className="rd" type="radio" name={`${id}-format`} checked={format === f.value} onChange={() => setFormat(f.value)} />
                {f.label}
              </label>
            ))}
          </fieldset>
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" disabled={isSending} onClick={() => setIsOpen(false)}>
              닫기
            </button>
            <button className="btn btn-primary" type="button" disabled={isSending} aria-busy={isSending || undefined} onClick={() => void send(submit)}>
              {isSending ? <span className="spinner" aria-hidden="true" /> : null}
              파일 받기
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
