// 접속기록 점검 모듈(OPS-275, FR-064). 이상 건 근거 읽기 경로를 연다. 하루 탐지 작업은 src/jobs/access-review.ts가 이 모듈의 공개 면을 쓴다.
import { type DynamicModule, Module } from '@nestjs/common';
import { AccessFindingEvidenceQuery } from './application/access-finding-evidence.js';
import type { AccessFindingEvidenceStore } from './domain/ports.js';
import { AccessFindingEvidenceController } from './inbound/access-finding-evidence.controller.js';

export interface AccessReviewModuleDeps {
  readonly evidence: AccessFindingEvidenceStore;
}

@Module({})
export class AccessReviewModule {
  static register(deps: AccessReviewModuleDeps): DynamicModule {
    return {
      module: AccessReviewModule,
      controllers: [AccessFindingEvidenceController],
      providers: [{ provide: AccessFindingEvidenceQuery, useFactory: () => new AccessFindingEvidenceQuery(deps.evidence) }],
    };
  }
}
