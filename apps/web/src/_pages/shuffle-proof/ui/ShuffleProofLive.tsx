'use client';
// SCR-019의 실제 공시 기록(d5 §5.19, ADR-0232). 셔플 검증 정보 API를 읽어 본문을 그리고, ⑥ 다시 계산은 결과 파일을 모아 브라우저에서 한다(토큰 해시는 서버로 보내지 않는다).
import { useEffect, useState } from 'react';
import { useLateQuery } from '@peaket/api-client/query/late';
import { SORT_MODE_LABEL } from '@/entities/production';
import { ORIGINS } from '@/shared/config/origins';
import { eventLabelOf, NO_FILE_FLAGS, sortModeOf } from '../model/proof-view';
import { runVerification } from '../model/verify-client';
import { estimateDownload, pickStoredToken } from '../model/verify-flow';
import { ProofHeading, ProofNoFile, ShuffleProofBody } from './ShuffleProofBody';

const sha256Hex = async (text: string): Promise<string> => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), (b) => b.toString(16).padStart(2, '0')).join('');

/** 대기실이 둔 회차 저장값(docs/frontend.md §3.12)에서 실제로 보낸 토큰의 해시를 만든다. 못 만들면 자동으로 채우지 않는다 */
async function storedHash(eventId: string, fifo: boolean): Promise<string | undefined> {
  try {
    const token = pickStoredToken(JSON.parse(localStorage.getItem(`peaket.queue.${eventId}`) ?? 'null'), fifo);
    return token && crypto.subtle ? await sha256Hex(token) : undefined;
  } catch {
    return undefined;
  }
}

const loadProof = async (eventId: string) => (await import('../api/proof-query')).lateProof(eventId);
const loadEvent = async (eventId: string) => (await import('@/shared/api/public-event')).latePublicEvent(eventId);

/**
 * 셔플 공시 기록을 읽어 상태별 본문을 그린다. 읽기에 실패하면 파일 없음 화면과 [다시 시도]를 보이고,
 * 공연 이름은 따로 읽고, 읽지 못해도 공시 기록은 그대로 보인다.
 * '다시 계산'은 결과 파일을 브라우저에서 받아 Worker로 확인한다(토큰 원문은 서버로 보내지 않는다).
 */
export function ShuffleProofLive({ eventId, backHref }: { eventId: string; backHref: string }) {
  const read = useLateQuery(eventId, loadProof);
  const event = useLateQuery(eventId, loadEvent);
  const eventLabel = event.status === 'ready' ? eventLabelOf(event.data) : undefined;
  const [autofill, setAutofill] = useState<string | undefined>();
  /** 대기실 추첨 없이 선착순으로만 열렸는가. 아직 모르면 undefined다 */
  const isFifo = read.status === 'ready' ? read.data.api.lobby === null : undefined;
  useEffect(() => {
    if (isFifo !== undefined) void storedHash(eventId, isFifo).then(setAutofill);
  }, [eventId, isFifo]);

  if (read.status === 'loading') {
    return (
      <p className="t-md muted p-6" role="status">
        검증 정보를 불러오는 중입니다
      </p>
    );
  }
  if (read.status === 'error') {
    return (
      <>
        <ProofHeading eventLabel={eventLabel} backHref={backHref} sortLabel="" v={NO_FILE_FLAGS} openText="" seedAt="" />
        <ProofNoFile retryHref={backHref} onRetry={read.retry} />
      </>
    );
  }
  const { api, proof, flags } = read.data;
  const groups = [api.lobby, api.batch].filter((g) => g?.seed);
  const largest = groups.reduce((a, g) => ((g?.participantCount ?? 0) > (a?.participantCount ?? 0) ? g : a), groups[0] ?? null);
  const sizeNotice = largest ? estimateDownload(largest) : null;
  return (
    <>
      <ProofHeading eventLabel={eventLabel} backHref={backHref} sortLabel={SORT_MODE_LABEL[sortModeOf(api)]} v={flags} openText={proof.open.at} seedAt={proof.seed.at} />
      <ShuffleProofBody
        proof={proof}
        v={flags}
        verifierKey="live"
        {...(autofill ? { autofill } : {})}
        {...(sizeNotice ? { sizeNotice } : {})}
        onVerify={(h, ctx) => runVerification(api, h, ORIGINS.queueFiles, ctx)}
      />
    </>
  );
}
