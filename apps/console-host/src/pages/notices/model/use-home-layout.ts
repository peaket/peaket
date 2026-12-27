// 홈 구성 탭의 상태(SCR-068 [홈 구성], d5 §7.16): 읽은 판, 고치는 중인 구성과 게시 사유, 게시와 배너 이미지.
// 탭을 옮겨도 쓰던 것이 남게 화면이 갖는다. 게시는 고치기 시작한 판을 If-Match로 싣는다.
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { saleReviewsQuery } from '@/shared/api/sale-reviews-query';
import { homeLayoutView, type HomeLayoutView } from './home-layout';
import type { NoticeActions } from './notice-actions';
import { homeLayoutQuery } from './notice-queries';

interface HomeLayoutInput {
  actions: NoticeActions | null;
  /** 이 탭이 열려 있고 구성을 읽어도 되는가 */
  active: boolean;
  /** 템플릿과 홈 구성은 한 번에 하나만 보낸다. 보내는 중 표시를 화면이 함께 갖는다 */
  setBusy: (busy: boolean) => void;
  notify: (text: string) => void;
}

export function useHomeLayout({ actions, active, setBusy, notify }: HomeLayoutInput) {
  const client = useQueryClient();
  const homeRead = useQuery({ ...homeLayoutQuery, enabled: active });
  /** 판매 승인 목록(홈 구성 공연 ID를 고칠 때 다시 판정하는 데 쓴다, TR-07) */
  const approvedRead = useQuery({ ...saleReviewsQuery('APPROVED'), enabled: active });
  const approvedProductionIds = useMemo(() => (approvedRead.data?.items ?? []).flatMap((i) => (i.productionId ? [i.productionId] : [])), [approvedRead.data]);
  /** 고치는 중인 홈 구성. 서버에서 새로 받을 때마다 그 판에서 다시 시작한다 */
  const [view, setView] = useState<HomeLayoutView | null>(null);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  // 홈 구성과 승인 목록은 사람이 열거나 [다시 불러오기]를 누를 때, 게시한 때만 새로 온다(저절로 다시 묻지 않아 고치던 값을 덮지 않는다)
  const { data: homeLayout, dataUpdatedAt: homeReadAt } = homeRead;
  const { data: approvedPage, dataUpdatedAt: approvedReadAt } = approvedRead;
  useEffect(() => {
    if (homeLayout && approvedPage) setView(homeLayoutView(homeLayout, { nowMs: Date.now(), approvedProductionIds }));
  }, [homeLayout, homeReadAt, approvedPage, approvedReadAt, approvedProductionIds]);
  const reload = () => Promise.all([homeRead.refetch(), approvedRead.refetch()]);

  const publish = async () => {
    if (!actions || !view) return;
    setBusy(true);
    setProblem(null);
    const out = await actions.publishHomeLayout(view, reason);
    setBusy(false);
    if (out.kind === 'done') {
      setReason('');
      notify('홈에 게시했습니다. 1분 안에 반영됩니다 [가정].');
      // 게시의 답이 새 판을 준다
      if (out.value) client.setQueryData(homeLayoutQuery.queryKey, out.value as typeof homeLayout);
    } else if (out.kind === 'problem') {
      setProblem(out.message);
      // 새로 읽기도 실패하면 화면은 지금 값을 그대로 둔다
      if (out.status === 412) await reload();
    } else if (out.kind === 'invalid') {
      setProblem(out.message);
    }
  };

  const uploadBanner = async (index: number, file: File) => {
    const target = view?.banners[index];
    if (!actions || !target) return;
    setBusy(true);
    const out = await actions.uploadBanner(file);
    setBusy(false);
    if (out.kind === 'done') {
      const imageId = out.value?.imageId ?? '';
      // 올리는 동안 고친 값과 바꾼 차례를 덮지 않는다. 저장된 배너는 ID로, 아직 ID가 없는 새 배너는 자리로 찾는다
      const isTarget = (id: string | undefined, i: number) => (target.bannerId === undefined ? i === index : id === target.bannerId);
      setView((now) => now && { ...now, banners: now.banners.map((b, i) => (isTarget(b.bannerId, i) ? { ...b, imageId } : b)) });
      notify('배너 이미지를 올렸습니다.');
    } else if (out.kind === 'problem' || out.kind === 'invalid') {
      setProblem(out.message);
    }
  };

  return { reads: [homeRead, approvedRead], view, setView, approvedProductionIds, reason, setReason, problem, publish, uploadBanner, reload };
}
