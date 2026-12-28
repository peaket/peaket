// SCR-032 법정 문서 내려받기. 링크로 열면 검사 중(409)이나 로그인 만료(401) 때 콘솔을 벗어나 오류 글만 남아, 받아서 저장한다.
import { useState } from 'react';
import { kstExact } from '@/shared/lib/kst';
import { failureOf } from '@/shared/api/ops-read';
import type { DocumentRow } from './compliance';
import { type ComplianceDesk, ops } from './use-compliance-desk';

const EXTENSIONS: Readonly<Record<string, string>> = { 'application/pdf': 'pdf', 'text/csv': 'csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx' };
const UTF8_BOM = '\ufeff';

const hexOf = (bytes: ArrayBuffer): string => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256Of = async (file: Blob): Promise<string> => hexOf(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));

/**
 * 받은 본문을 서버가 만든 파일 그대로 되돌린다. 텍스트 응답은 브라우저가 맨 앞의 BOM(글자 방식 표시)을 떼고 주어,
 * 그대로 저장하면 기관에 낼 파일의 SHA-256이 승인한 파일과 달라진다. 되돌려도 다르면 null이다
 */
export async function originalFileOf(body: unknown, doc: Pick<DocumentRow, 'mediaType' | 'sha256'>): Promise<Blob | null> {
  const type = doc.mediaType;
  const candidates = body instanceof Blob ? [body] : [new Blob([String(body)], { type }), new Blob([UTF8_BOM, String(body)], { type })];
  if (!doc.sha256) return candidates[0]!;
  for (const file of candidates) if ((await sha256Of(file)) === doc.sha256) return file;
  return null;
}

/** '제출 파일_20261228.csv' */
export function documentFileName(doc: Pick<DocumentRow, 'label' | 'uploadedAt' | 'mediaType'>): string {
  const day = kstExact(doc.uploadedAt).match(/^(\d+)\.(\d+)\.(\d+)/);
  const stamp = day ? `_${day[1]}${day[2]!.padStart(2, '0')}${day[3]!.padStart(2, '0')}` : '';
  return `${doc.label}${stamp}.${EXTENSIONS[doc.mediaType] ?? 'bin'}`;
}

function save(name: string, file: Blob): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadProblem(e: unknown): string {
  const { status, type } = failureOf(e);
  if (status === 409) return '아직 내려받을 수 없는 파일입니다. 악성 코드 검사가 끝났는지 상세를 다시 읽어 확인해 주세요';
  if (status === 401) return '로그인이 끝나 내려받지 못했습니다. 다시 로그인해 주세요';
  if (status === 403) return '이 파일을 내려받을 권한이 없습니다';
  if (status === 404) return '파일을 찾을 수 없습니다. 보관 기한이 지나 지웠을 수 있습니다';
  if (type === 'compliance-document-storage-unavailable') return '파일 저장소에 닿지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  return '파일을 내려받지 못했습니다. 잠시 뒤 다시 시도해 주세요';
}

export function useDocumentDownload({ refuse, setNotice }: ComplianceDesk) {
  /** 받는 중인 문서 */
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const download = async (doc: DocumentRow) => {
    // 내려받을 때마다 열람 기록이 남는다. 두 번 눌러도 한 번만 부른다
    if (downloadingId !== null) return;
    setDownloadingId(doc.documentId);
    setNotice(null);
    try {
      const { getOpsComplianceDocument } = await ops();
      const { data } = await getOpsComplianceDocument(doc.documentId);
      const file = await originalFileOf(data, doc);
      if (file) save(documentFileName(doc), file);
      else refuse('받은 파일의 SHA-256이 서버에 적힌 값과 달라 저장하지 않았습니다. 다시 내려받아 주세요');
    } catch (e) {
      refuse(downloadProblem(e));
    } finally {
      setDownloadingId(null);
    }
  };

  return { downloadingId, download };
}
