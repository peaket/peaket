// SCR-067 표본 검토의 읽기: 진행과 아직 기록하지 않은 표본을 함께 읽어 화면 상태 하나로 모은다(FR-049, d5 §7.15).
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@peaket/api-client';
import { opsApiAvailable } from '@/shared/api';
import { missingReview, type ReviewKind, type ReviewProgress, type SampleRow } from './review';
import { botReviewQuery, pendingSamplesQuery } from './review-queries';

export type Load =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; progress: ReviewProgress; samples: SampleRow[] }
  | { kind: 'empty' }
  | { kind: 'expired' }
  | { kind: 'config' }
  | { kind: 'no-access' }
  | { kind: 'error'; message: string };

export function useReviewLoad({ eventId, reviewKind, isAllowed }: { eventId: string; reviewKind: ReviewKind; isAllowed: boolean }): Load {
  const canRead = eventId !== '' && isAllowed && opsApiAvailable();
  const progressRead = useQuery({ ...botReviewQuery(eventId, reviewKind), enabled: canRead });
  const samplesRead = useQuery({ ...pendingSamplesQuery(eventId, reviewKind), enabled: canRead });
  return loadOf(eventId, progressRead, samplesRead);
}

interface Read<T> {
  data: T | undefined;
  error: unknown;
}

/** 두 읽기를 화면 상태 하나로. 하나라도 읽지 못하면 그 까닭을 보인다 */
function loadOf(eventId: string, progress: Read<ReviewProgress>, samples: Read<SampleRow[]>): Load {
  if (eventId === '') return { kind: 'idle' };
  if (!opsApiAvailable()) return { kind: 'config' };
  const failure = progress.error ?? samples.error;
  if (failure) return loadFailure(failure);
  if (!progress.data || !samples.data) return { kind: 'loading' };
  return progress.data.targetCount === 0 ? { kind: 'empty' } : { kind: 'ready', progress: progress.data, samples: samples.data };
}

function loadFailure(e: unknown): Load {
  if (e instanceof ApiError) {
    if (e.status === 403) return { kind: 'no-access' };
    if (e.status === 404) return missingReview(e.type);
    if (e.status === 410) return { kind: 'expired' };
    if (e.status === 503) return { kind: 'error', message: '표본 원장에 닿지 못했습니다. 잠시 뒤 다시 시도해 주세요.' };
    return { kind: 'error', message: `표본을 불러오지 못했습니다(HTTP ${e.status}). 잠시 뒤 다시 시도해 주세요.` };
  }
  return { kind: 'error', message: '표본을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.' };
}
