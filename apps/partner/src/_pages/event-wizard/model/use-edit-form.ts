'use client';
// SCR-021 등록 정보 고치기의 입력과 저장: 적은 값, 칸의 오류, 저장 결과. 바뀐 칸만 PATCH로 보내고 연 때의 판을 If-Match로 쓴다.
// 부르는 쪽이 서버 값으로 다시 열 때마다 이 훅을 쓰는 부품을 새로 만든다. 뒤에서 다시 받은 값은 쓰던 글을 덮지 않는다(frontend.md §3.1.1).
import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { updatePartnerProduction, type PartnerProductionWithEtag } from '@/shared/api/partner-live';
import { productionSaved } from '@/shared/api/queries/productions';
import { changedFields, draftOf, editFieldId, ifMatchOf, saveProblemOf, validateEditDraft, type EditDraft, type EditField, type EditFieldError } from './edit-draft';
import { problemOf } from './edit-live';

/** 폼이 시작한 값과 그 판. 저장은 이 판을 If-Match로 보낸다 */
interface Opened {
  baseline: EditDraft;
  etag: string | null;
  version: number;
}

const openedOf = ({ detail, etag }: PartnerProductionWithEtag): Opened => ({ baseline: draftOf(detail), etag, version: detail.version });

/** 저장 결과 안내. 다시 불러오기·다시 저장·로그인은 안내 안의 단추로만 한다(고친 값을 말없이 버리지 않는다) */
export interface EditNotice {
  tone: 'ok' | 'bad';
  text: string;
  traceId?: string;
  reload?: boolean;
  retry?: boolean;
  login?: boolean;
}

function focusFirst(errors: readonly EditFieldError[]): void {
  const first = errors.find((e) => editFieldId(e.field) !== undefined);
  const id = first ? editFieldId(first.field) : undefined;
  if (id) document.getElementById(id)?.focus();
}

/** 칸 오류를 저장 결과 안내로 바꾼다(칸을 짚을 수 없는 400만 폼 전체 줄로 남긴다) */
function noticeOf(e: unknown, changed: readonly EditField[]): { notice: EditNotice; errors: EditFieldError[] } {
  const p = saveProblemOf(e, changed);
  return {
    notice: {
      tone: 'bad',
      text: p.text,
      ...(p.traceId ? { traceId: p.traceId } : {}),
      ...(p.reload ? { reload: true } : {}),
      ...(p.kind === 'server' ? { retry: true } : {}),
      ...(p.kind === 'login' ? { login: true } : {}),
    },
    errors: p.fields.filter((f) => f !== 'form').map((field) => ({ field, message: p.text })),
  };
}

export interface EditFormOptions {
  productionId: string;
  /** 폼을 시작할 서버 값과 그 판. 처음 한 번만 읽는다 */
  start: PartnerProductionWithEtag;
  /** 승인 이력이 있어 공연장을 바꿀 수 없는가(지금 서버 값) */
  placeLocked: boolean;
}

export function useEditForm({ productionId, start, placeLocked }: EditFormOptions) {
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState<Opened>(() => openedOf(start));
  const [form, setForm] = useState<EditDraft>(opened.baseline);
  const [errors, setErrors] = useState<EditFieldError[]>([]);
  const [notice, setNotice] = useState<EditNotice | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  /** 같은 틱에 두 번 눌러도 한 번만 보낸다(단추를 끄기 전에 온 두 번째 누름) */
  const inFlight = useRef(false);

  const changes = useMemo(() => changedFields(opened.baseline, form), [opened, form]);

  function update(patch: Partial<EditDraft>, field: EditField) {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((prev) => prev.filter((e) => e.field !== field && e.field !== 'form'));
    setSaved(false);
    setNotice(null);
  }

  function reset() {
    setForm(opened.baseline);
    setErrors([]);
    setNotice(null);
    setSaved(false);
  }

  // 찾기 칸의 효과가 이 함수에 기댄다. 그릴 때마다 새로 만들면 실패할 때마다 다시 찾는다
  const onSearchError = useCallback((e: unknown) => {
    const p = problemOf(e);
    setNotice(p.kind === 'login' ? { tone: 'bad', text: p.text, login: true } : { tone: 'bad', text: '공연장·아티스트를 찾지 못했습니다. 잠시 뒤 다시 시도해 주세요.' });
  }, []);

  async function save() {
    if (inFlight.current || busy) return;
    const found = validateEditDraft(form, { placeLocked });
    const { body, fields } = changes;
    if (found.length > 0) {
      setErrors(found);
      setNotice(null);
      focusFirst(found);
      return;
    }
    if (fields.length === 0) return;
    inFlight.current = true;
    setBusy(true);
    setErrors([]);
    setNotice(null);
    try {
      const next = await updatePartnerProduction(productionId, body, { ifMatch: ifMatchOf(opened.etag, opened.version) });
      await productionSaved(queryClient, productionId, next);
      const reopened = openedOf(next);
      setOpened(reopened);
      setForm(reopened.baseline);
      setSaved(true);
      setNotice({ tone: 'ok', text: '바뀐 칸만 서버에 저장했습니다.' });
    } catch (e: unknown) {
      const out = noticeOf(e, fields);
      setErrors(out.errors);
      setNotice(out.notice);
      focusFirst(out.errors);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return { form, errors, notice, busy, saved, changedCount: changes.fields.length, update, reset, save, onSearchError };
}
