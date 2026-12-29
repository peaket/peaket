// SCR-073 디자인 보드(?state= 미리보기). 실제 경로는 ConnectedPage를 쓰고, 보드는 고정 자료만 그린다.
// d5 §7.20 그림의 목록·상세·빈 화면·권한 없음 네 상태를 그린다.
import type { OpsNotificationTemplate, OpsNotificationTemplateDetail } from '@peaket/api-client/model';
import { useBoardPage } from '@/shared/lib/board';
import { DEFAULT, STATES } from '../states';
import { DetailPanel } from './DetailPanel';
import { ListPanel, type ListFilters } from './ListPanel';

const ID = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';

const row = (over: Partial<OpsNotificationTemplate> = {}): OpsNotificationTemplate => ({
  templateId: ID,
  kind: 'BOOKING_CONFIRMED',
  locale: 'ko',
  version: 2,
  status: 'ACTIVE',
  active: true,
  templateCode: 'PEAKET_BOOKING_CONFIRMED_KO_V2',
  categoryCode: '003001',
  messageType: 'BA',
  emphasizeType: 'NONE',
  contentSha256: '3f9a6c21a8b4d7e0f1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708',
  gitSha: '8b2e1d4',
  provider: 'SOLAPI',
  providerTemplateId: 'KA01PF-TPL-2',
  providerStatus: 'APPROVED',
  reviewChecklistVersion: 'v1',
  createdAt: '2026-11-20T03:00:00.000Z',
  reviewedAt: '2026-11-20T06:00:00.000Z',
  submittedAt: '2026-11-20T06:10:00.000Z',
  providerDecidedAt: '2026-11-22T01:00:00.000Z',
  activatedAt: '2026-11-26T01:00:00.000Z',
  retiredAt: null,
  ...over,
});

export const PREVIEW_ROWS: OpsNotificationTemplate[] = [
  row(),
  row({ templateId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02', version: 1, status: 'RETIRED', active: false, activatedAt: '2026-11-20T00:00:00.000Z', retiredAt: '2026-11-26T01:00:00.000Z' }),
  row({ templateId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e03', kind: 'EVENT_CANCELLATION_CONFIRMED', version: 1, status: 'IN_REVIEW', active: false, provider: null, providerTemplateId: null, providerStatus: null, reviewChecklistVersion: null, submittedAt: null, providerDecidedAt: null, activatedAt: null }),
  row({ templateId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e04', locale: 'en', version: 1, status: 'SUBMITTED', active: false, providerStatus: 'INSPECTING', activatedAt: null }),
];

export const PREVIEW_DETAIL: OpsNotificationTemplateDetail = {
  ...row(),
  body: '[피켓] #{공연명} 예매가 확정되었습니다.\n#{회차일시}\n예매 확인서는 마이 티켓에서 보세요.',
  fallbackBody: '피켓: #{공연명} #{회차일시} 예매 확정. 마이 티켓에서 확인하세요.',
  checks: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10'],
  previousTemplateId: '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02',
  previousVersion: 1,
  events: [
    { eventId: 'e-1', event: 'REGISTERED', actorId: '0a1b2c3d-0000-4000-8000-000000000001', reasonCode: null, note: null, createdAt: '2026-11-20T03:00:00.000Z' },
    { eventId: 'e-2', event: 'REVIEW_REQUESTED', actorId: '0a1b2c3d-0000-4000-8000-000000000002', reasonCode: null, note: null, createdAt: '2026-11-20T05:00:00.000Z' },
    { eventId: 'e-3', event: 'REVIEW_APPROVED', actorId: '0a1b2c3d-0000-4000-8000-000000000002', reasonCode: null, note: 'C1~C10 확인', createdAt: '2026-11-20T06:00:00.000Z' },
    { eventId: 'e-4', event: 'SUBMITTED', actorId: '0a1b2c3d-0000-4000-8000-000000000001', reasonCode: null, note: null, createdAt: '2026-11-20T06:10:00.000Z' },
    { eventId: 'e-5', event: 'PROVIDER_APPROVED', actorId: null, reasonCode: null, note: null, createdAt: '2026-11-22T01:00:00.000Z' },
    { eventId: 'e-6', event: 'ACTIVATED', actorId: '0a1b2c3d-0000-4000-8000-000000000003', reasonCode: null, note: null, createdAt: '2026-11-26T01:00:00.000Z' },
  ],
};

const NOOP_FILTERS: ListFilters = { kind: '', locale: '', status: '' };
const noop = () => undefined;

export function PreviewBoard() {
  const { state } = useBoardPage('알림 템플릿 관리', STATES, DEFAULT);
  if (state === '상세') {
    return <DetailPanel role="commander" layout="desktop" accountId={null} detail={PREVIEW_DETAIL} busy={false} problem={null} onBack={noop} onReview={noop} onSubmit={noop} onRefresh={noop} onActivate={noop} onRetire={noop} />;
  }
  if (state === '권한 없음') {
    return <DetailPanel role="viewer" layout="desktop" accountId={null} detail={PREVIEW_DETAIL} busy={false} problem={null} onBack={noop} onReview={noop} onSubmit={noop} onRefresh={noop} onActivate={noop} onRetire={noop} />;
  }
  return <ListPanel role="commander" layout="desktop" items={state === '빈 화면' ? [] : PREVIEW_ROWS} filters={NOOP_FILTERS} onFilters={noop} onOpen={noop} onCreate={noop} />;
}
