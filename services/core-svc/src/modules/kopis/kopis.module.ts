// kopis 모듈 조립. HTTP로는 관제의 전송 기록 읽기만 받는다. 보내는 일은 정비 일(kopis-report)이 한다(ADR-0433).
import { type DynamicModule, Module } from '@nestjs/common';
import type { Database } from '@peaket/platform';
import { DrizzleKopisReportRecords } from './adapters/db/drizzle-kopis-report-records.js';
import { PromoterKopisReports } from './application/kopis-report-records.js';
import type { KopisReportRecords } from './domain/report-records.js';
import { OpsKopisReportsController } from './inbound/ops-kopis-reports.controller.js';

const NO_RECORDS: KopisReportRecords = { ofPromoter: async () => [] };

@Module({})
export class KopisModule {
  /** database에는 관제 역할(core_ops) 연결을 준다. memory에서 기록을 주지 않으면 빈 목록이다 */
  static register(o: { storage: 'memory'; records?: KopisReportRecords } | { storage: 'database'; opsDatabase: Database }): DynamicModule {
    const records = o.storage === 'database' ? new DrizzleKopisReportRecords(o.opsDatabase) : (o.records ?? NO_RECORDS);
    return { module: KopisModule, controllers: [OpsKopisReportsController], providers: [{ provide: PromoterKopisReports, useValue: new PromoterKopisReports(records) }] };
  }
}
