'use client';
// SCR-023 [상품 만들기]·[상품 고치기] 실제 API 판(openapi createPartnerProduct·updatePartnerProduct).
// 값과 저장은 use-product-save, 입력 칸은 ProductFormFields가 갖고, 이 파일은 폼의 틀과 저장 결과를 잇는다. 목업 ProductForm은 ?state= 미리보기에 남긴다.
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import type { PartnerProductDetail } from '@/shared/api/partner-live';
import { routes } from '@/shared/config/routes';
import { BigScreenNotice } from '@/shared/ui/BigScreenNotice';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import { savedText, type ProductFormValues } from '../../model/product-live';
import { useProductSave } from '../../model/use-product-save';
import { NoticeBanner } from './NoticeBanner';
import { ProductFormFields } from './ProductFormFields';
import { ProductPictureCard } from './ProductPictureCard';

export function LiveProductForm({ listHref, editing }: { listHref: string; editing?: PartnerProductDetail }) {
  const form = useProductSave(editing);
  const { values: v, saved, outcome, isSending, createdId, createdStatus } = form;
  const goods = !v.ticketLinked;
  const isBusy = isSending || createdId !== null;
  /** 저장하기 전에 초점이 있던 칸. 저장하는 동안 칸이 잠겨 초점을 잃으므로 풀린 뒤에 돌려준다 */
  const focusedBefore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (isBusy) return;
    const isFocusLost = document.activeElement === null || document.activeElement === document.body;
    if (isFocusLost) focusedBefore.current?.focus();
    focusedBefore.current = null;
  }, [isBusy]);
  const submitLabel = submitLabelOf(isBusy, editing !== undefined, v.status);

  return (
    <>
      <section className="col md:hidden" style={{ gap: 12 }} aria-labelledby="h-new-m">
        <h2 className="t-lg" id="h-new-m">
          {editing ? '상품 고치기' : '새 상품'}
        </h2>
        <BigScreenNotice title="상품 만들기·게시는 태블릿이나 데스크톱에서 합니다" />
        <Link className="link-more" href={listHref} style={{ alignSelf: 'flex-start', minHeight: 44 }}>
          상품 목록 보기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      </section>
      <form
        className="card col max-md:hidden"
        style={{ padding: 24, gap: 20 }}
        aria-labelledby="h-new"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          focusedBefore.current = document.activeElement as HTMLElement | null;
          form.save();
        }}
      >
        <div className="row between wrap" style={{ gap: 8 }}>
          <h2 className="t-lg" id="h-new">
            {editing ? '상품 고치기' : '새 상품'}
            {editing ? <span className="sr-only"> · {editing.name}</span> : null}
          </h2>
          <span className="t-xs muted">(필수) 칸을 채워야 게시할 수 있습니다</span>
        </div>

        <NoticeBanner notice={createdStatus === null ? null : { kind: 'ok', text: savedText(createdStatus) }} />

        {/* 저장하는 동안 고친 칸은 보낸 값에 들지 않는다. 등록 위저드처럼 칸을 잠근다 */}
        <fieldset disabled={isBusy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <ProductFormFields values={v} errors={form.errors} setValues={form.setValues} saved={saved} isEditing={editing !== undefined} />
        </fieldset>

        <NoticeBanner notice={outcome} />
        {outcome?.todos && outcome.todos.length > 0 ? (
          <ul className="col t-sm" style={{ gap: 6 }}>
            {outcome.todos.map((todo) => (
              <li key={todo.text}>
                {todo.text}{' '}
                <Link className="link" href={todo.href}>
                  {todo.link} 열기
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {outcome?.action === 'check-list' ? (
          <Link className="link-more" href={listHref} style={{ alignSelf: 'flex-start' }}>
            상품 목록에서 확인하기
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        ) : null}
        {outcome?.action === 'reread' && saved !== null ? (
          <button className="btn btn-outline" type="button" disabled={isSending} style={{ alignSelf: 'flex-start' }} onClick={() => form.rereadSaved(saved.productId)}>
            <i className="ic ic-refresh" aria-hidden="true" />
            저장된 내용 다시 불러오기
          </button>
        ) : null}
        {createdId !== null ? (
          <p className="t-sm" role="status">
            상품을 저장했습니다. 고치기 화면으로 옮기는 중입니다. <Link href={routes.product(createdId)}>바로 가기</Link>
          </p>
        ) : null}
        {editing ? null : <p className="t-sm muted">상품 사진은 저장한 뒤 고치기 화면에서 올립니다.</p>}
        <div className="row between wrap" style={{ gap: 12, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
          <p className="t-sm muted grow">{goods ? '게시하면 굿즈 스토어에 바로 보입니다.' : '게시하면 굿즈 스토어와 마이 티켓의 연동 부가 상품에 바로 보입니다.'}</p>
          <div className="row" style={{ gap: 8 }}>
            <Link className="btn btn-ghost" href={listHref}>
              목록으로
            </Link>
            <button className="btn btn-primary" type="submit" aria-busy={isBusy} aria-disabled={isBusy}>
              {isBusy ? <span className="spinner" aria-hidden="true" /> : null}
              {submitLabel}
            </button>
          </div>
        </div>
      </form>
      {saved !== null ? <ProductPictureCard saved={saved} isBusy={isBusy} send={form.send} onChanged={form.acceptPicture} /> : null}
      {form.isAskingAgain ? (
        <ConfirmDialog title="같은 상품이 하나 더 생길 수 있습니다" confirmLabel="그래도 만들기" onCancel={form.stopAsking} onConfirm={form.saveAnyway}>
          <p>앞서 보낸 만들기의 답을 받지 못해, 고치기 전 내용의 상품이 이미 만들어졌을 수 있습니다. 지금 저장하면 고친 내용으로 새 상품을 만듭니다. 상품 목록에서 먼저 확인해 주세요.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function submitLabelOf(isBusy: boolean, isEditing: boolean, status: ProductFormValues['status']): string {
  if (isBusy) return '저장하는 중';
  if (isEditing) return '고치기 저장';
  return status === 'DRAFT' ? '초안으로 저장하기' : '스토어에 게시하기';
}
