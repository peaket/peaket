// 홈 구성 탭의 상태(SCR-068 [홈 구성], d5 §7.16): 읽은 판, 고치는 중인 구성과 게시 사유, 게시와 배너 이미지.
// 탭을 옮겨도 쓰던 것이 남게 화면이 갖는다. 게시는 고치기 시작한 판을 If-Match로 싣는다.
// 서버의 구성이 바뀌어도 고치던 구성은 저절로 버리지 않는다. 두 판이 다르면 부르는 쪽이 어느 쪽에서 이어 갈지 고르게 한다.
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { homeLayoutView, type ApprovedProduction, type HomeLayoutView } from './home-layout';
import { bannerKey } from './home-layout-edit';
import type { NoticeActions } from './notice-actions';
import { approvedProductionsQuery, homeLayoutQuery } from './notice-queries';

interface HomeLayoutInput {
  actions: NoticeActions | null;
  /** 이 탭이 열려 있고 구성을 읽어도 되는가 */
  active: boolean;
  /** 템플릿과 홈 구성은 한 번에 하나만 보낸다. 보내는 중 표시를 화면이 함께 갖는다 */
  setBusy: (busy: boolean) => void;
  notify: (text: string) => void;
}

/** 받기 전의 빈 목록 */
const NONE: readonly ApprovedProduction[] = [];

export function useHomeLayout({ actions, active, setBusy, notify }: HomeLayoutInput) {
  const client = useQueryClient();
  const homeRead = useQuery({ ...homeLayoutQuery, enabled: active });
  const approvedRead = useQuery({ ...approvedProductionsQuery, enabled: active });
  const { data: homeLayout } = homeRead;
  const { data: approved } = approvedRead;
  const productions = approved ?? NONE;
  const approvedProductionIds = useMemo(() => productions.map((p) => p.productionId), [productions]);
  /** 서버의 지금 구성 */
  const saved = useMemo(() => (homeLayout && approved ? homeLayoutView(homeLayout, { nowMs: Date.now(), approvedProductionIds }) : null), [homeLayout, approved, approvedProductionIds]);
  /** 고치는 중인 구성. 고치기 전에는 null이다 */
  const [edited, setEdited] = useState<HomeLayoutView | null>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  /** 이 화면에서 올린 이미지의 미리보기 주소. 전에 올린 이미지의 주소는 서버가 주지 않는다 */
  const [previews, setPreviews] = useState<Readonly<Record<string, string>>>({});
  const view = edited ?? saved;

  const publish = async () => {
    if (!actions || !view) return;
    setBusy(true);
    setProblem(null);
    const out = await actions.publishHomeLayout(view, reason);
    setBusy(false);
    if (out.kind === 'done') {
      setReason('');
      setEdited(null);
      notify('홈에 게시했습니다. 1분 안에 반영됩니다.');
      // 게시의 답이 새 판을 준다
      if (out.value) client.setQueryData(homeLayoutQuery.queryKey, out.value as typeof homeLayout);
    } else if (out.kind === 'problem') {
      setProblem(out.message);
      if (out.status === 412) {
        setEdited(view);
        await homeRead.refetch();
      }
    } else if (out.kind === 'invalid') {
      setProblem(out.message);
    }
  };

  const uploadBanner = async (index: number, file: File) => {
    const target = view?.banners[index];
    if (!actions || !target) return;
    setBusy(true);
    setProblem(null);
    const out = await actions.uploadBanner(file);
    setBusy(false);
    if (out.kind === 'done') {
      const { imageId = '', previewUrl } = out.value ?? {};
      if (previewUrl) setPreviews((now) => ({ ...now, [imageId]: previewUrl }));
      // 올리는 동안 고친 값과 바꾼 차례를 덮지 않는다
      setEdited((now) => {
        const current = now ?? view;
        return { ...current, banners: current.banners.map((b) => (bannerKey(b) === bannerKey(target) ? { ...b, imageId } : b)) };
      });
      notify('배너 이미지를 올렸습니다. 게시해야 홈에 나옵니다.');
    } else if (out.kind === 'problem' || out.kind === 'invalid') {
      setProblem(out.message);
    }
  };

  return {
    reads: [homeRead, approvedRead],
    view,
    change: setEdited,
    productions,
    previews,
    /** 고치는 사이 다른 운영자가 저장한 구성. 없으면 null */
    conflict: edited && saved && edited.version !== saved.version ? saved : null,
    /** 고치던 것을 버리고 서버의 구성에서 다시 시작한다 */
    takeSaved: () => {
      setEdited(null);
      setProblem(null);
      return homeRead.refetch();
    },
    /** 다른 운영자의 저장을 보고도 고치던 구성으로 이어 간다. 다음 게시는 지금 판 위에 덮는다 */
    keepMine: () => {
      setEdited((now) => (now && saved ? { ...now, version: saved.version } : now));
      setProblem(null);
    },
    reason,
    setReason,
    problem,
    publish,
    uploadBanner,
  };
}
