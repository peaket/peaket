'use client';
// 새 공연 등록 화면이 여는 초안을 정한다(ADR-0607 결정 5). 이 탭이 쓰던 초안이면 바로 열고, 다른 때의 초안이 있으면 사람이 고르게 한다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { depsFor, readTabDraftId, removeOldDrafts, writeTabDraftId, type DraftOwner } from '../lib/browser-deps.ts';
import { openDraftSession, resumableDrafts, type DraftSession } from '../model/session.ts';
import type { DraftRecord } from '../model/record.ts';

export type NewDraftStart =
  | { status: 'loading' }
  | { status: 'choosing'; records: DraftRecord[]; inUse: string | null }
  | { status: 'ready'; session: DraftSession };

export interface NewDraft {
  start: NewDraftStart;
  resume: (record: DraftRecord) => void;
  discard: (record: DraftRecord) => void;
  /** 빈 초안으로 시작한다. 쓰던 초안이 있으면 지운다 */
  startOver: () => void;
}

export function useNewDraft(owner: DraftOwner): NewDraft {
  const { status } = owner;
  const accountKey = owner.status === 'known' ? owner.accountKey : '';
  const deps = useMemo(() => depsFor(status === 'known' ? { status, accountKey } : { status: 'unknown' }), [status, accountKey]);
  const [start, setStart] = useState<NewDraftStart>({ status: 'loading' });
  const session = useRef<DraftSession | null>(null);
  /** 여는 일은 차례로 한다. 겹치면 제 잠금을 '다른 탭'으로 본다 */
  const opening = useRef<Promise<void>>(Promise.resolve());

  const adopt = useCallback((next: DraftSession) => {
    session.current = next;
    writeTabDraftId(next.draftId);
    setStart({ status: 'ready', session: next });
  }, []);

  const openFresh = useCallback(async () => {
    const fresh = await openDraftSession(deps, accountKey, crypto.randomUUID());
    if (fresh !== 'in-use') adopt(fresh);
  }, [deps, accountKey, adopt]);

  useEffect(() => {
    if (status === 'loading') return;
    let isLeft = false;
    const begin = async () => {
      removeOldDrafts();
      const records = await resumableDrafts(deps, accountKey);
      const mine = records.find((r) => r.draftId === readTabDraftId());
      const opened = mine ? await openDraftSession(deps, accountKey, mine.draftId) : 'in-use';
      if (isLeft) {
        if (opened !== 'in-use') opened.release();
        return;
      }
      if (opened !== 'in-use') adopt(opened);
      else if (records.length > 0) setStart({ status: 'choosing', records, inUse: null });
      else await openFresh();
    };
    opening.current = opening.current.then(begin);
    return () => {
      isLeft = true;
      session.current?.release();
      session.current = null;
    };
  }, [status, deps, accountKey, adopt, openFresh]);

  const resume = useCallback(
    (record: DraftRecord) => {
      void openDraftSession(deps, record.accountKey, record.draftId).then((opened) => {
        if (opened === 'in-use') setStart((s) => (s.status === 'choosing' ? { ...s, inUse: record.draftId } : s));
        else adopt(opened);
      });
    },
    [deps, adopt],
  );

  const discard = useCallback(
    (record: DraftRecord) => {
      const erase = async () => {
        const opened = await openDraftSession(deps, record.accountKey, record.draftId);
        if (opened === 'in-use') return setStart((s) => (s.status === 'choosing' ? { ...s, inUse: record.draftId } : s));
        await opened.autosave.close();
        opened.release();
        const records = await resumableDrafts(deps, record.accountKey);
        if (records.length === 0) await openFresh();
        else setStart({ status: 'choosing', records, inUse: null });
      };
      void erase();
    },
    [deps, openFresh],
  );

  const startOver = useCallback(() => {
    const leave = async () => {
      const used = session.current;
      session.current = null;
      await used?.autosave.close();
      used?.release();
      await openFresh();
    };
    void leave();
  }, [openFresh]);

  return { start, resume, discard, startOver };
}
