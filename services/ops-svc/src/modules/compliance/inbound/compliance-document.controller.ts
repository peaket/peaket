// 받는 층: 법정 원본 올리기·내려받기(F-07-11, FR-033·034, openapi notices/{noticeId}/documents,
// data-requests/{requestId}/documents, documents/{documentId}).
// 올리기는 multipart/form-data, PDF만(20MB [가정])이고 operator·commander만 한다. 내려받기도 operator·commander만 한다.
// 내려받기는 CLEAN일 때만, Content-Disposition: attachment(서버가 정한 이름)와 nosniff로 준다.
// 제출 파일 내려받기의 열람 기록 접속지는 팬 조회 가림 열람과 같은 입구 규칙(clientIpOf)으로 고른다.
import { Controller, Get, Header, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  CreateOpsComplianceDataRequestDocumentResponse,
  CreateOpsComplianceNoticeDocumentResponse,
  GetOpsComplianceDocumentResponse,
} from '@peaket/contracts/openapi/ops';
import { AcceptMultipart, ContractParams, ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ComplianceDocuments } from '../application/compliance-documents.js';
import { COMPLIANCE_DOCUMENT_MAX_BYTES } from '../domain/compliance-document.js';
import { clientIpOf } from '../../fan-lookup/index.js';
import { readComplianceUploadForm } from './compliance-multipart.js';

const NoticeIdParams = z.object({ noticeId: z.string() }).strict();
const RequestIdParams = z.object({ requestId: z.string() }).strict();
const DocumentIdParams = z.object({ documentId: z.string() }).strict();

const tooLarge = () => new ProblemError({ type: 'compliance-document-too-large', status: 413, title: '원본은 한 파일 20MB까지 올릴 수 있습니다' });
const actorOf = (me: Principal) => ({ accountId: me.accountId, role: me.role ?? '' });

@Controller('v1/ops/compliance')
export class ComplianceDocumentController {
  constructor(private readonly documents: ComplianceDocuments) {}

  @Post('notices/:noticeId/documents')
  @HttpCode(201)
  @Roles(['operator', 'commander'])
  @AcceptMultipart({ maxBytes: COMPLIANCE_DOCUMENT_MAX_BYTES + 64 * 1024, tooLarge, bulkhead: { name: 'ops-compliance-document', limit: 4, retryAfterSeconds: 1 } })
  @ContractRouteSchema({ params: NoticeIdParams, responses: { 201: CreateOpsComplianceNoticeDocumentResponse } })
  async uploadNotice(
    @ContractParams(NoticeIdParams) params: z.output<typeof NoticeIdParams>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    const form = await readComplianceUploadForm(request);
    const file = form.files.find((f) => f.field === 'file');
    return this.documents.upload(
      'NOTICE',
      params.noticeId,
      { ...(form.fields.get('kind')?.[0] ? { kind: form.fields.get('kind')![0]! } : {}), ...(file ? { fileName: file.name, contentType: file.type, bytes: file.bytes } : {}) },
      actorOf(me),
    );
  }

  @Post('data-requests/:requestId/documents')
  @HttpCode(201)
  @Roles(['operator', 'commander'])
  @AcceptMultipart({ maxBytes: COMPLIANCE_DOCUMENT_MAX_BYTES + 64 * 1024, tooLarge, bulkhead: { name: 'ops-compliance-document', limit: 4, retryAfterSeconds: 1 } })
  @ContractRouteSchema({ params: RequestIdParams, responses: { 201: CreateOpsComplianceDataRequestDocumentResponse } })
  async uploadDataRequest(
    @ContractParams(RequestIdParams) params: z.output<typeof RequestIdParams>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    const form = await readComplianceUploadForm(request);
    const file = form.files.find((f) => f.field === 'file');
    return this.documents.upload(
      'DATA_REQUEST',
      params.requestId,
      { ...(form.fields.get('kind')?.[0] ? { kind: form.fields.get('kind')![0]! } : {}), ...(file ? { fileName: file.name, contentType: file.type, bytes: file.bytes } : {}) },
      actorOf(me),
    );
  }

  @Get('documents/:documentId')
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @ContractRouteSchema({ params: DocumentIdParams, responses: { 200: GetOpsComplianceDocumentResponse } })
  async download(
    @ContractParams(DocumentIdParams) params: z.output<typeof DocumentIdParams>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const out = await this.documents.download(params.documentId, actorOf(me), { sourceIp: clientIpOf(request) });
    void reply
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `attachment; filename="${out.fileName}"`)
      .type(out.contentType)
      .send(Buffer.from(out.bytes));
  }
}
