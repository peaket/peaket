// 법정 조치 모듈 조립(F-07-11). 메모리(단위·local)와 Drizzle(운영) 저장소를 고른다.
// 이번 범위: 통보(기존)·자료 요청·보안 사고·접속기록 점검·법정 원본. 재인증·파일 저장·추출 원천은 AppModule이 넘기고,
// 없으면 닫힌 기본값(403·503·PENDING)을 쓴다. DB 조립은 파일 저장소가 없으면 업로드를 503으로 닫는다(바이트를 DB에 넣지 않는다).
import { type DynamicModule, Module, type Provider } from '@nestjs/common';
import { type Clock, CLOCK, type Database } from '@peaket/platform';
import type { AdminDataAccessStore } from '../audit/index.js';
import { MemoryComplianceNoticeStore } from './adapters/memory-compliance-notice-store.js';
import { DrizzleComplianceNoticeStore } from './adapters/db/drizzle-compliance-notice-store.js';
import { MemoryComplianceRecords } from './adapters/memory-compliance-records.js';
import { DrizzleComplianceRecords } from './adapters/db/drizzle-compliance-records.js';
import {
  MemoryComplianceDocumentBlobs,
  PendingComplianceScanner,
  UnavailableAuthorityData,
  UnavailableAuthorityExtractor,
  UnavailableComplianceDocumentBlobs,
  UnavailableComplianceReauth,
} from './adapters/defaults.js';
import { NoopComplianceAudit } from './adapters/noop-compliance-audit.js';
import { UnavailableComplianceCore } from './adapters/unavailable-compliance-core.js';
import { ComplianceDocuments } from './application/compliance-documents.js';
import { AccessReviews } from './application/access-reviews.js';
import { ComplianceNotices } from './application/compliance-notices.js';
import { DataRequests } from './application/data-requests.js';
import { Incidents } from './application/incidents.js';
import { TakedownReports } from './application/takedown-reports.js';
import type {
  AuthorityDataCounter,
  AuthorityExtractor,
  ComplianceAlerts,
  ComplianceAudit,
  ComplianceCore,
  ComplianceDocumentBlobs,
  ComplianceDocumentScanner,
  ComplianceNoticeStore,
  ComplianceRecordsStore,
  ComplianceReauth,
  DataRequestExtractSignals,
} from './domain/ports.js';
import { ComplianceAccessReviewController } from './inbound/compliance-access-review.controller.js';
import { ComplianceDataRequestController } from './inbound/compliance-data-request.controller.js';
import { ComplianceDocumentController } from './inbound/compliance-document.controller.js';
import { ComplianceIncidentController } from './inbound/compliance-incident.controller.js';
import { PROVISION_STATISTICS, ProvisionStatisticsController } from './inbound/provision-statistics.controller.js';
import { ComplianceNoticeController } from './inbound/compliance-notice.controller.js';

export const COMPLIANCE_STORE = Symbol('peaket.ops.compliance-store');
export const COMPLIANCE_CORE = Symbol('peaket.ops.compliance-core');
export const COMPLIANCE_AUDIT = Symbol('peaket.ops.compliance-audit');
export const COMPLIANCE_RECORDS = Symbol('peaket.ops.compliance-records');
export const COMPLIANCE_REAUTH = Symbol('peaket.ops.compliance-reauth');
export const COMPLIANCE_DOCUMENT_BLOBS = Symbol('peaket.ops.compliance-document-blobs');
export const COMPLIANCE_DOCUMENT_SCANNER = Symbol('peaket.ops.compliance-document-scanner');
export const COMPLIANCE_AUTHORITY_DATA = Symbol('peaket.ops.compliance-authority-data');
export const COMPLIANCE_AUTHORITY_EXTRACTOR = Symbol('peaket.ops.compliance-authority-extractor');
export const COMPLIANCE_DEMO_MODE = Symbol('peaket.ops.compliance-demo-mode');
export const COMPLIANCE_DATA_ACCESS = Symbol('peaket.ops.compliance-data-access');
export const COMPLIANCE_ALERTS = Symbol('peaket.ops.compliance-alerts');
export const COMPLIANCE_EXTRACT_SIGNALS = Symbol('peaket.ops.compliance-extract-signals');

/** 통보 밖 법정 기록의 공통 배선. 시험은 저장소·재인증·파일 저장·추출 원천을 바꿔 끼운다 */
export interface CompliancePortsWiring {
  readonly records?: ComplianceRecordsStore;
  readonly reauth?: ComplianceReauth;
  readonly documentBlobs?: ComplianceDocumentBlobs;
  readonly documentScanner?: ComplianceDocumentScanner;
  readonly authorityData?: AuthorityDataCounter;
  readonly authorityExtractor?: AuthorityExtractor;
  /** 시연 데이터(데모 환경)의 본인 종결 예외. 기본 false */
  readonly demoMode?: boolean;
  /** 관리 계정 개인정보 열람 기록(제출 파일 내려받기의 DATA_EXPORT, C-T19 ①, 자료 요청 상세의 VIEW_UNMASKED, C-T62 ⑥). 앱 조립이 넘긴다. 없으면 기록하지 않는다 */
  readonly dataAccess?: AdminDataAccessStore;
  /** 뽑기 결과 신호(ops_data_request_extract_total). 없으면 세지 않는다 */
  readonly extractSignals?: DataRequestExtractSignals;
  /** 관제 경보(보안 사고 등록 SEV1, 악성 원본 SEV2). 앱 조립이 넘긴다. 없으면 열지 않는다 */
  readonly alerts?: ComplianceAlerts;
  /** 긴급 통신사실확인 요청을 여는가. 없으면 환경 값 PEAKET_EMERGENCY_CDR이 'open'일 때만 연다(기본 닫힘, ADR-0549) */
  readonly emergencyOpen?: boolean;
}

export interface MemoryComplianceWiring extends CompliancePortsWiring {
  readonly store?: ComplianceNoticeStore;
  readonly core?: ComplianceCore;
  readonly audit?: ComplianceAudit;
}
export interface DatabaseComplianceWiring extends CompliancePortsWiring {
  readonly database: Database;
  readonly core?: ComplianceCore;
  readonly audit?: ComplianceAudit;
}

@Module({})
export class ComplianceModule {
  static register(o: ({ storage: 'memory' } & MemoryComplianceWiring) | ({ storage: 'database' } & DatabaseComplianceWiring)): DynamicModule {
    const store: ComplianceNoticeStore = o.storage === 'memory' ? (o.store ?? new MemoryComplianceNoticeStore()) : new DrizzleComplianceNoticeStore(o.database);
    const records: ComplianceRecordsStore = o.records ?? (o.storage === 'memory' ? new MemoryComplianceRecords() : new DrizzleComplianceRecords(o.database));
    const core = o.core ?? new UnavailableComplianceCore();
    const audit = o.audit ?? new NoopComplianceAudit();
    const reauth = o.reauth ?? new UnavailableComplianceReauth();
    const documentBlobs = o.documentBlobs ?? (o.storage === 'memory' ? new MemoryComplianceDocumentBlobs() : new UnavailableComplianceDocumentBlobs());
    const documentScanner = o.documentScanner ?? new PendingComplianceScanner();
    const authorityData = o.authorityData ?? new UnavailableAuthorityData();
    const authorityExtractor = o.authorityExtractor ?? new UnavailableAuthorityExtractor();
    const demoMode = o.demoMode === true;
    const emergencyOpen = o.emergencyOpen ?? process.env.PEAKET_EMERGENCY_CDR?.trim() === 'open';
    const providers: Provider[] = [
      { provide: COMPLIANCE_STORE, useValue: store },
      { provide: COMPLIANCE_CORE, useValue: core },
      { provide: COMPLIANCE_AUDIT, useValue: audit },
      { provide: COMPLIANCE_RECORDS, useValue: records },
      { provide: PROVISION_STATISTICS, useValue: records },
      { provide: COMPLIANCE_REAUTH, useValue: reauth },
      { provide: COMPLIANCE_DOCUMENT_BLOBS, useValue: documentBlobs },
      { provide: COMPLIANCE_DOCUMENT_SCANNER, useValue: documentScanner },
      { provide: COMPLIANCE_AUTHORITY_DATA, useValue: authorityData },
      { provide: COMPLIANCE_AUTHORITY_EXTRACTOR, useValue: authorityExtractor },
      { provide: COMPLIANCE_DEMO_MODE, useValue: demoMode },
      // 선택 배선은 없으면 null(Nest 값 공급자는 undefined를 받지 않는다)
      { provide: COMPLIANCE_DATA_ACCESS, useValue: o.dataAccess ?? null },
      { provide: COMPLIANCE_ALERTS, useValue: o.alerts ?? null },
      { provide: COMPLIANCE_EXTRACT_SIGNALS, useValue: o.extractSignals ?? null },
      {
        // 통보 조치 결과서(LCH-160): 차단·철회 뒤 자동으로 만들고 다시 만들기 경로가 쓴다
        provide: TakedownReports,
        useFactory: (s: ComplianceNoticeStore, c: ComplianceCore, r: ComplianceRecordsStore, b: ComplianceDocumentBlobs, a: ComplianceAudit, clock: Clock) =>
          new TakedownReports({ notices: s, core: c, documents: r, blobs: b, audit: a, clock }),
        inject: [COMPLIANCE_STORE, COMPLIANCE_CORE, COMPLIANCE_RECORDS, COMPLIANCE_DOCUMENT_BLOBS, COMPLIANCE_AUDIT, CLOCK],
      },
      {
        provide: ComplianceNotices,
        useFactory: (s: ComplianceNoticeStore, c: ComplianceCore, a: ComplianceAudit, clock: Clock, r: ComplianceRecordsStore, reports: TakedownReports) =>
          new ComplianceNotices({ store: s, core: c, audit: a, clock, documents: r, reports }),
        inject: [COMPLIANCE_STORE, COMPLIANCE_CORE, COMPLIANCE_AUDIT, CLOCK, COMPLIANCE_RECORDS, TakedownReports],
      },
      {
        provide: DataRequests,
        useFactory: (
          r: ComplianceRecordsStore,
          a: ComplianceAudit,
          clock: Clock,
          v: ComplianceReauth,
          d: AuthorityDataCounter,
          x: AuthorityExtractor,
          b: ComplianceDocumentBlobs,
          signals: DataRequestExtractSignals | null,
          access: AdminDataAccessStore | null,
        ) =>
          new DataRequests({
            records: r,
            audit: a,
            clock,
            reauth: v,
            dataCounter: d,
            extractor: x,
            blobs: b,
            emergencyOpen,
            ...(signals ? { extractSignals: signals } : {}),
            ...(access ? { dataAccess: access } : {}),
          }),
        inject: [
          COMPLIANCE_RECORDS,
          COMPLIANCE_AUDIT,
          CLOCK,
          COMPLIANCE_REAUTH,
          COMPLIANCE_AUTHORITY_DATA,
          COMPLIANCE_AUTHORITY_EXTRACTOR,
          COMPLIANCE_DOCUMENT_BLOBS,
          COMPLIANCE_EXTRACT_SIGNALS,
          COMPLIANCE_DATA_ACCESS,
        ],
      },
      {
        provide: Incidents,
        useFactory: (r: ComplianceRecordsStore, a: ComplianceAudit, clock: Clock, alerts: ComplianceAlerts | null) => new Incidents({ records: r, audit: a, clock, ...(alerts ? { alerts } : {}) }),
        inject: [COMPLIANCE_RECORDS, COMPLIANCE_AUDIT, CLOCK, COMPLIANCE_ALERTS],
      },
      {
        provide: AccessReviews,
        useFactory: (r: ComplianceRecordsStore, a: ComplianceAudit, clock: Clock, demo: boolean) => new AccessReviews({ records: r, audit: a, clock, demoMode: demo }),
        inject: [COMPLIANCE_RECORDS, COMPLIANCE_AUDIT, CLOCK, COMPLIANCE_DEMO_MODE],
      },
      {
        provide: ComplianceDocuments,
        useFactory: (
          r: ComplianceRecordsStore,
          s: ComplianceNoticeStore,
          b: ComplianceDocumentBlobs,
          sc: ComplianceDocumentScanner,
          a: ComplianceAudit,
          clock: Clock,
          access: AdminDataAccessStore | null,
          alerts: ComplianceAlerts | null,
        ) => new ComplianceDocuments({ records: r, notices: s, blobs: b, scanner: sc, audit: a, clock, emergencyOpen, ...(access ? { dataAccess: access } : {}), ...(alerts ? { alerts } : {}) }),
        inject: [COMPLIANCE_RECORDS, COMPLIANCE_STORE, COMPLIANCE_DOCUMENT_BLOBS, COMPLIANCE_DOCUMENT_SCANNER, COMPLIANCE_AUDIT, CLOCK, COMPLIANCE_DATA_ACCESS, COMPLIANCE_ALERTS],
      },
    ];
    return {
      module: ComplianceModule,
      controllers: [ComplianceNoticeController, ComplianceDataRequestController, ComplianceIncidentController, ComplianceAccessReviewController, ComplianceDocumentController, ProvisionStatisticsController],
      providers,
    };
  }
}
