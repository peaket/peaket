'use client';
// 새 공연 등록 화면이 여는 초안을 정한다(ADR-0607 결정 5). 이 탭이 쓰던 초안이면 바로 열고, 다른 때의 초안이 있으면 사람이 고르게 한다.
// 계정에 임시저장한 초안을 열 때 이 브라우저에만 있는 변경이 있으면 둘 가운데 고르게 한다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AccountDraft } from '../lib/account-api.ts';
import { depsFor, readTabDraftId, removeOldDrafts, writeTabDraftId, type DraftOwner } from '../lib/browser-deps.ts';
import { accountOpeningOf, contentFromAccount } from '../model/account-open.ts';
import { accountDraftQuery } from '../model/account-queries.ts';
import { openDraftSession, resumableDrafts, type DraftSession } from '../model/session.ts';
import { recordKey, type DraftRecord } from '../model/record.ts';

export type NewDraftStart =
  | { status: 'loading' }
  | { status: 'choosing'; records: DraftRecord[]; inUse: string | null }
  /** 이 브라우저의 변경과 계정의 내용이 다르다 */
  | { status: 'comparing'; local: DraftRecord; account: AccountDraft; isInUse: boolean }
  | { status: 'missing' }
  | { status: 'failed'; draftId: string }
  /** shouldSave면 열자마자 계정에 저장한다(새 초안으로 저장) */
  | { status: 'ready'; session: DraftSession; shouldSave: boolean; /** 열 때마다 다르다. 같은 초안의 내용을 바꿔 열어도 화면을 새로 그리게 한다 */ turn: number };

export interface NewDraft {
  start: NewDraftStart;
  resume: (record: DraftRecord) => void;
  discard: (record: DraftRecord) => void;
  /** 빈 초안으로 시작한다. 쓰던 초안이 있으면 이 브라우저에서 지운다 */
  startOver: () => void;
  /** 계정에 임시저장한 초안을 연다 */
  openAccountDraft: (draftId: string) => void;
  /** comparing에서 고른 것을 연다. 계정의 것을 고르면 이 브라우저의 변경은 지운다 */
  chooseLocal: () => void;
  chooseAccount: () => void;
  /** 쓰던 내용을 새 초안으로 옮기고 계정에 저장한다 */
  saveAsNew: () => void;
}

/** requested는 주소가 가리킨 계정 초안(/events/new?draft=)이다 */
export function useNewDraft(owner: DraftOwner, requested: string | null): NewDraft {
  const queryClient = useQueryClient();
  const { status } = owner;
  const accountKey = owner.status === 'known' ? owner.accountKey : '';
  const deps = useMemo(() => depsFor(status === 'known' ? { status, accountKey } : { status: 'unknown' }), [status, accountKey]);
  const [start, setStart] = useState<NewDraftStart>({ status: 'loading' });
  const session = useRef<DraftSession | null>(null);
  const turns = useRef(0);
  /** 여는 일은 차례로 한다. 겹치면 제 잠금을 '다른 탭'으로 본다 */
  const opening = useRef<Promise<void>>(Promise.resolve());

  const adopt = useCallback((next: DraftSession, shouldSave = false) => {
    session.current = next;
    writeTabDraftId(next.draftId);
    turns.current += 1;
    setStart({ status: 'ready', session: next, shouldSave, turn: turns.current });
  }, []);

  const openFresh = useCallback(async () => {
    const fresh = await openDraftSession(deps, accountKey, crypto.randomUUID());
    if (fresh !== 'in-use') adopt(fresh);
  }, [deps, accountKey, adopt]);

  /** 이 브라우저에 있는 초안을 연다. 다른 탭이 쓰고 있으면 false */
  const openLocal = useCallback(
    async (draftId: string): Promise<boolean> => {
      const opened = await openDraftSession(deps, accountKey, draftId);
      if (opened !== 'in-use') adopt(opened);
      return opened !== 'in-use';
    },
    [deps, accountKey, adopt],
  );

  const openTheirs = useCallback(
    async (account: AccountDraft): Promise<boolean> => {
      const mine = session.current?.draftId === account.draftId ? session.current : await openDraftSession(deps, accountKey, account.draftId);
      if (mine === 'in-use') return false;
      const content = contentFromAccount(account);
      await mine.autosave.replace(content);
      adopt({ ...mine, content, files: new Map(), restoredFrom: null });
      return true;
    },
    [deps, accountKey, adopt],
  );

  const openRequested = useCallback(
    async (draftId: string) => {
      const local = await deps.db.get(recordKey(accountKey, draftId)).catch(() => undefined);
      const inUse = () => setStart({ status: 'choosing', records: local ? [local] : [], inUse: draftId });
      let account: AccountDraft | null;
      try {
        account = await queryClient.fetchQuery(accountDraftQuery(draftId));
      } catch {
        // 서버에 닿지 않아도 이 브라우저에 있는 것은 이어서 쓸 수 있다. 판이 달라졌으면 저장할 때 묻는다
        if (!local) setStart({ status: 'failed', draftId });
        else if (!(await openLocal(draftId))) inUse();
        return;
      }
      const opening = accountOpeningOf(local, account);
      if (opening === 'missing') setStart({ status: 'missing' });
      else if (opening === 'ask') setStart({ status: 'comparing', local: local!, account: account!, isInUse: false });
      else if (!(await (opening === 'local' ? openLocal(draftId) : openTheirs(account!)))) inUse();
    },
    [deps, accountKey, queryClient, openLocal, openTheirs],
  );

  useEffect(() => {
    if (status === 'loading') return;
    let isLeft = false;
    const begin = async () => {
      removeOldDrafts();
      const records = await resumableDrafts(deps, accountKey);
      const mine = records.find((r) => r.draftId === readTabDraftId() && (requested === null || r.draftId === requested));
      if (isLeft) return;
      if (!(mine && (await openLocal(mine.draftId)))) {
        if (requested !== null) await openRequested(requested);
        else if (records.length > 0) setStart({ status: 'choosing', records, inUse: null });
        else await openFresh();
      }
      // 여는 사이에 화면을 떠났으면 방금 쥔 잠금을 놓는다
      if (isLeft) {
        session.current?.release();
        session.current = null;
      }
    };
    opening.current = opening.current.then(begin);
    return () => {
      isLeft = true;
      session.current?.release();
      session.current = null;
    };
  }, [status, deps, accountKey, requested, openFresh, openLocal, openRequested]);

  const resume = useCallback(
    (record: DraftRecord) => {
      const open = async () => {
        if (record.account) return openRequested(record.draftId);
        if (!(await openLocal(record.draftId))) setStart((s) => (s.status === 'choosing' ? { ...s, inUse: record.draftId } : s));
      };
      void open();
    },
    [openLocal, openRequested],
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

  const leaveCurrent = useCallback(async () => {
    const used = session.current;
    session.current = null;
    await used?.autosave.close();
    used?.release();
  }, []);

  const startOver = useCallback(() => void leaveCurrent().then(openFresh), [leaveCurrent, openFresh]);

  const saveAsNew = useCallback(() => {
    const move = async () => {
      const used = session.current;
      if (!used) return;
      const { account: _theirs, ...content } = used.autosave.value();
      const files = await deps.db.files(used.autosave.key).catch(() => used.files);
      const fresh = await openDraftSession(deps, accountKey, crypto.randomUUID());
      if (fresh === 'in-use') return;
      await fresh.autosave.replace(content);
      for (const [key, file] of files) await fresh.autosave.putFile(key, file);
      await leaveCurrent();
      adopt({ ...fresh, content, files }, true);
    };
    void move();
  }, [deps, accountKey, adopt, leaveCurrent]);

  const choose = (open: (s: Extract<NewDraftStart, { status: 'comparing' }>) => Promise<boolean>) => () => {
    if (start.status !== 'comparing') return;
    void open(start).then((isOpen) => {
      if (!isOpen) setStart({ ...start, isInUse: true });
    });
  };

  return {
    start,
    resume,
    discard,
    startOver,
    saveAsNew,
    openAccountDraft: useCallback(
      (draftId: string) => {
        const open = async () => {
          const account = await queryClient.fetchQuery(accountDraftQuery(draftId)).catch(() => undefined);
          if (account === undefined) setStart({ status: 'failed', draftId });
          else if (account === null) setStart({ status: 'missing' });
          else await openTheirs(account);
        };
        void open();
      },
      [queryClient, openTheirs],
    ),
    chooseLocal: choose((s) => openLocal(s.local.draftId)),
    chooseAccount: choose((s) => openTheirs(s.account)),
  };
}
