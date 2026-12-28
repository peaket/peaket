'use client';
// 공연 등록과 그 뒤의 남은 일: 공연과 좌석맵을 한 요청으로 만들고(ADR-0637) 이미지를 올린다(ADR-0607 결정 8). 요청이 여럿이라 끊길 수 있다.
// 어디까지 했는지를 초안에 적어, 새로고침한 뒤에도 공연을 다시 만들지 않고 남은 일만 이어서 한다. 모두 끝나면 초안을 지운다.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { DraftAutosave, Registered } from '@/features/partner-draft';
import { productionChanged, productionCreated } from '@/shared/api/queries/productions';
import { loadSeatmapRegistration } from '@/widgets/seatmap-editor';
import { requestKeyFor, toCreateBody, type WizardDraft } from '../../model/form';
import type { ImageSource, SendImage, UploadOutcome } from '../../model/image-upload';
import { runUploads, type ImageDraft } from '../../model/images';
import { createProduction, moveDraftImage, uploadProductionImage, type PartnerOpenWarning } from '../../model/wizard-api';

/** 줄마다의 올리기 상태 */
export type UploadRow = UploadOutcome | { key: string; status: 'uploading' };
export type SeatmapStep = { status: 'none' } | { status: 'saving' } | { status: 'saved' } | { status: 'failed'; message: string };

export interface Registration {
  registered: Registered;
  warnings: PartnerOpenWarning[];
  seatmap: SeatmapStep;
  images: readonly ImageDraft[];
  rows: ReadonlyMap<string, UploadRow>;
}

interface RegistrationInput {
  draftId: string;
  autosave: DraftAutosave;
  /** 이미지 줄 키 → 올릴 이미지가 있는 곳 */
  sourceOf: (key: string) => ImageSource | undefined;
  /** 계정 임시저장. 등록한 공연과 끝낸 일을 거기에도 적고, 다 끝나면 지운다 */
  account: {
    sync: () => Promise<void>;
    discard: () => Promise<void>;
    /** 보내는 중인 [임시저장]이 끝날 때까지 기다린다 */
    settled: () => Promise<void>;
  };
  onUnauthorized: () => void;
}

/** 큰 좌석맵을 초안에 두 벌 적지 않게, 같은 본문인지 볼 때는 요약값만 쓴다 */
async function digestOf(value: unknown): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

const SEATMAP_UNAVAILABLE = '좌석맵을 저장하지 못했습니다. 잠시 뒤 다시 저장해 주세요';

const sendFrom =
  (draftId: string): SendImage<ImageSource> =>
  (productionId, { key, alt, kind, order }, source) =>
    source === 'account' ? moveDraftImage(productionId, { draftId, imageKey: key, alt, order }) : uploadProductionImage(productionId, { key, kind, alt, order }, source);

/** 좌석맵과 이미지가 저마다 끝났거나 실패했다. 이어서 할 요청이 없다 */
const hasSettled = ({ seatmap, images, rows }: Registration): boolean =>
  seatmap.status !== 'saving' &&
  images.every(({ key }) => {
    const row = rows.get(key);
    return row !== undefined && row.status !== 'uploading';
  });

/** 앞서 등록만 끝난 초안이면 그때까지 한 일에서 시작한다 */
function resumedFrom(autosave: DraftAutosave, images: readonly ImageDraft[]): Registration | null {
  const { registered, seatmap } = autosave.value();
  if (!registered) return null;
  const saved = registered.hasSeatmap ? 'saved' : 'none';
  return {
    registered,
    warnings: [],
    seatmap: seatmap && !registered.hasSeatmap ? { status: 'failed', message: SEATMAP_UNAVAILABLE } : { status: saved },
    images,
    rows: new Map(images.map((x) => [x.key, registered.imageKeys.includes(x.key) ? { key: x.key, kind: x.kind, status: 'done' } : { key: x.key, kind: x.kind, status: 'error', message: '아직 올리지 않았습니다' }])),
  };
}

export function useRegistration({ draftId, autosave, sourceOf, account, onUnauthorized }: RegistrationInput, initialImages: readonly ImageDraft[]) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<Registration | null>(() => resumedFrom(autosave, initialImages));
  const accountDraft = useRef(account);
  accountDraft.current = account;
  /** 이어지는 비동기 일이 읽는 가장 새 값 */
  const latest = useRef(state);
  /** 올리기는 한 번에 하나씩 한다. 나란히 보내면 앞 장이 올라갔는지 모른 채 순서를 정한다 */
  const uploads = useRef<Promise<void>>(Promise.resolve());
  /** 답을 잃어 올라갔을 수 있는 줄 키. 다음 장의 순서를 정할 때 자리를 센다 */
  const lostKeys = useRef(new Set<string>());

  const update = useCallback((patch: (r: Registration) => Registration) => {
    if (!latest.current) return;
    latest.current = patch(latest.current);
    setState(latest.current);
  }, []);

  /** 한 일을 초안에 적는다. 남은 일이 없으면 초안을 지운다 */
  const keep = useCallback(async () => {
    const now = latest.current;
    if (!now) return;
    autosave.change({ registered: now.registered });
    await autosave.flush();
    if (!hasSettled(now)) return;
    // 하던 [임시저장]이 뒤늦게 끝나면 지웠어야 할 초안이 계정에 남는다
    await accountDraft.current.settled();
    const last = latest.current;
    // 기다리는 사이 다시 하기 시작한 일이 있으면 그 일이 끝날 때 적는다
    if (!last || !hasSettled(last)) return;
    const isSeatmapDone = last.seatmap.status === 'saved' || last.seatmap.status === 'none';
    if (isSeatmapDone && last.images.every((x) => last.registered.imageKeys.includes(x.key))) {
      await accountDraft.current.discard();
      return autosave.close();
    }
    // 다른 컴퓨터가 끝낸 일을 남은 일로 보지 않게 계정에도 적는다
    await accountDraft.current.sync();
  }, [autosave]);

  const saveSeatmap = useCallback(async () => {
    const doc = autosave.value().seatmap?.doc;
    const now = latest.current;
    if (!doc || !now) return;
    update((r) => ({ ...r, seatmap: { status: 'saving' } }));
    const result = await loadSeatmapRegistration()
      .then((m) => m.saveFirstSeatmap(now.registered.productionId, doc))
      .catch(() => ({ ok: false as const, message: SEATMAP_UNAVAILABLE }));
    update((r) => (result.ok ? { ...r, seatmap: { status: 'saved' }, registered: { ...r.registered, hasSeatmap: true } } : { ...r, seatmap: { status: 'failed', message: result.message } }));
    await keep();
  }, [autosave, keep, update]);

  /** 이 줄들을 한 장씩 올린다. 시작할 때의 가장 새 값으로 순서를 정한다 */
  const upload = useCallback(
    async (keys: readonly string[]) => {
      const now = latest.current;
      if (!now) return;
      const { productionId, imageKeys } = now.registered;
      // 올리기 코드는 이때 늦게 싣는다. 덩어리를 받지 못하면 줄마다 오류(다시 올리기 가능)가 된다(runUploads)
      await runUploads({
        load: () => import('../../model/image-upload'),
        productionId,
        images: now.images,
        fileOf: sourceOf,
        send: sendFrom(draftId),
        done: imageKeys,
        lost: [...lostKeys.current],
        only: keys,
        onEach: (row) => {
          if (row.mayBeUploaded) lostKeys.current.add(row.key);
          update((r) => ({ ...r, rows: new Map(r.rows).set(row.key, row), registered: row.status === 'done' ? { ...r.registered, imageKeys: [...r.registered.imageKeys, row.key] } : r.registered }));
          // 로그인이 끝났으면 등록 경로처럼 로그인으로 보낸다
          if (row.status === 'error' && row.unauthorized) onUnauthorized();
        },
      });
      await keep();
      void productionChanged(queryClient, productionId);
    },
    [draftId, sourceOf, keep, onUnauthorized, queryClient, update],
  );

  /** 포스터부터 한 장씩 올린다. only를 주면 그 줄만 다시 올린다. 앞서 하던 올리기가 있으면 그 뒤에 한다 */
  const uploadImages = useCallback(
    async (only?: readonly string[]) => {
      const now = latest.current;
      if (!now || now.images.length === 0) return keep();
      const keys = now.images.map((x) => x.key).filter((key) => !now.registered.imageKeys.includes(key) && now.rows.get(key)?.status !== 'uploading' && (!only || only.includes(key)));
      update((r) => ({ ...r, rows: new Map([...r.rows, ...keys.map((key) => [key, { key, status: 'uploading' }] as const)]) }));
      const turn = uploads.current.then(() => upload(keys));
      uploads.current = turn.catch(() => {});
      await turn;
    },
    [keep, update, upload],
  );

  const register = useCallback(
    async (draft: WizardDraft) => {
      const doc = autosave.value().seatmap?.doc;
      const first = doc && doc.order.length > 0 ? await loadSeatmapRegistration().then((m) => ({ body: m.firstSeatmapBody(doc), timeoutMs: m.SAVE_TIMEOUT_MS })) : undefined;
      const event = toCreateBody(draft);
      const requestKey = requestKeyFor(autosave.value().requestKey ?? null, first ? { ...event, seatmap: await digestOf(first.body) } : event, () => crypto.randomUUID());
      // 답을 잃고 새로고침해도 같은 키로 다시 보내게, 보내기 전에 키를 적어 둔다
      autosave.change({ requestKey });
      await autosave.flush();
      const { productionId, eventIds, warnings } = await createProduction(first ? { ...event, seatmap: first.body } : event, requestKey.key, first?.timeoutMs);
      latest.current = { registered: { productionId, eventIds, hasSeatmap: first !== undefined, imageKeys: [] }, warnings, seatmap: { status: first ? 'saved' : 'none' }, images: draft.images, rows: new Map() };
      setState(latest.current);
      productionCreated(queryClient);
      // 공연을 만든 것부터 적는다. 여기서 끊겨도 공연이 둘이 되지 않는다
      autosave.change({ registered: latest.current.registered });
      await autosave.flush();
      await accountDraft.current.sync();
      void uploadImages();
    },
    [autosave, queryClient, uploadImages],
  );

  // 화면을 떠나도 하던 일의 결과는 초안에 적힌다. 다시 그릴 화면만 없다
  useEffect(() => () => void autosave.flush(), [autosave]);

  return { registration: state, register, saveSeatmap, uploadImages };
}
