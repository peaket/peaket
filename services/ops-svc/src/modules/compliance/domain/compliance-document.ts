// 법정 원본·제출 파일의 순수 규칙(F-07-11, control-tower §9 '자료 추출 및 법정 대장 관리', ADR-0159 결정 9).
// PDF만(확장자 .pdf와 첫 바이트 %PDF-가 함께), 20MB [가정]까지, 압축 파일은 받지 않는다.
// 바이트는 DB에 넣지 않는다. 저장은 ComplianceDocumentBlobs 포트(운영 S3, 시험·local 메모리)가 맡는다.
export const COMPLIANCE_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
export const COMPLIANCE_DOCUMENT_UPLOAD_KINDS = ['OFFICIAL_LETTER', 'COURT_WARRANT'] as const;
/** TAKEDOWN_REPORT는 서버가 만드는 통보 조치 결과서다(LCH-160, takedown-report.ts, ADR-0400). 올리기로는 만들 수 없다 */
export const COMPLIANCE_DOCUMENT_KINDS = ['OFFICIAL_LETTER', 'COURT_WARRANT', 'SUBMISSION_FILE', 'TAKEDOWN_REPORT'] as const;
export const COMPLIANCE_DOCUMENT_MEDIA_TYPES = ['application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] as const;
export const COMPLIANCE_SCAN_STATUSES = ['PENDING', 'CLEAN', 'THREAT'] as const;

export type ComplianceDocumentUploadKind = (typeof COMPLIANCE_DOCUMENT_UPLOAD_KINDS)[number];
export type ComplianceDocumentKind = (typeof COMPLIANCE_DOCUMENT_KINDS)[number];
export type ComplianceDocumentMediaType = (typeof COMPLIANCE_DOCUMENT_MEDIA_TYPES)[number];
export type ComplianceScanStatus = (typeof COMPLIANCE_SCAN_STATUSES)[number];
export type ComplianceDocumentOwnerKind = 'NOTICE' | 'DATA_REQUEST';

export interface ComplianceDocumentRecord {
  readonly documentId: string;
  readonly ownerKind: ComplianceDocumentOwnerKind;
  readonly ownerId: string;
  readonly kind: ComplianceDocumentKind;
  readonly mediaType: ComplianceDocumentMediaType;
  readonly sizeBytes: number;
  /** SHA-256(hex) */
  readonly sha256: string;
  readonly scanStatus: ComplianceScanStatus;
  /** 올린 파일 이름을 정화한 메타데이터. 경로·제어 문자를 남기지 않는다 */
  readonly originalName: string;
  /** 서버가 만든 객체 키. 공개하지 않는다 */
  readonly objectKey: string;
  readonly uploadedBy: string;
  readonly uploadedAtMs: number;
}

export interface ComplianceDocumentUploadRejection {
  readonly status: 413 | 415;
  readonly type: 'compliance-document-too-large' | 'compliance-document-type-invalid';
  readonly title: string;
  readonly detail?: string;
}

const PDF_MAGIC = Buffer.from('%PDF-', 'ascii');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);

const startsWith = (bytes: Uint8Array, magic: Uint8Array): boolean => {
  if (bytes.byteLength < magic.byteLength) return false;
  for (let i = 0; i < magic.byteLength; i += 1) if (bytes[i] !== magic[i]) return false;
  return true;
};

/** 파일 이름에서 경로·제어 문자·양방향 제어 문자를 지운다. 메타데이터로만 남긴다 */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return cleaned.slice(0, 200) || 'upload.pdf';
}

/** PDF가 아니거나 압축 파일이면 415, 20MB를 넘으면 413 */
export function validatePdfUpload(input: { readonly name: string; readonly bytes: Uint8Array }): ComplianceDocumentUploadRejection | undefined {
  if (input.bytes.byteLength > COMPLIANCE_DOCUMENT_MAX_BYTES) {
    return { status: 413, type: 'compliance-document-too-large', title: '원본은 한 파일 20MB까지 올릴 수 있습니다' };
  }
  if (startsWith(input.bytes, ZIP_MAGIC) || startsWith(input.bytes, GZIP_MAGIC)) {
    return { status: 415, type: 'compliance-document-type-invalid', title: 'PDF만 올릴 수 있습니다(확장자 .pdf와 첫 바이트 %PDF-)' };
  }
  if (!input.name.toLowerCase().endsWith('.pdf') || !startsWith(input.bytes, PDF_MAGIC)) {
    return { status: 415, type: 'compliance-document-type-invalid', title: 'PDF만 올릴 수 있습니다(확장자 .pdf와 첫 바이트 %PDF-)' };
  }
  return undefined;
}

export function extensionOfMediaType(mediaType: ComplianceDocumentMediaType): 'pdf' | 'csv' | 'xlsx' {
  if (mediaType === 'text/csv') return 'csv';
  if (mediaType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return 'xlsx';
  return 'pdf';
}

/** 내려받기 파일 이름. 서버가 정하고 ASCII 영문·숫자·하이픈만 쓴다(콘솔 안에서 열지 않는다) */
export function downloadFileName(d: Pick<ComplianceDocumentRecord, 'documentId' | 'kind' | 'mediaType' | 'uploadedAtMs'>): string {
  const kind = d.kind.replace(/_/g, '-');
  const day = new Date(d.uploadedAtMs).toISOString().slice(0, 10).replace(/-/g, '');
  return `${kind}-${d.documentId}-${day}.${extensionOfMediaType(d.mediaType)}`;
}

/** 객체 키는 서버가 만든다. 파일 이름을 키에 쓰지 않는다 */
export function objectKeyOf(ownerKind: ComplianceDocumentOwnerKind, ownerId: string, documentId: string): string {
  return `compliance/${ownerKind === 'NOTICE' ? 'notices' : 'data-requests'}/${ownerId}/${documentId}`;
}

export function isComplianceDocumentMediaType(value: string): value is ComplianceDocumentMediaType {
  return (COMPLIANCE_DOCUMENT_MEDIA_TYPES as readonly string[]).includes(value);
}
