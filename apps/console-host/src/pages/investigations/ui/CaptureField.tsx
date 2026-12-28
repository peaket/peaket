// SCR-070 화면 캡처와 가릴 자리(ADR-0173 결정 9). 그림 위를 끌거나 자리를 숫자로 적어 상자를 두고, 서버가 그 자리를 칠한 사본을 만든다.
import { useEffect, useId, useState } from 'react';
import { MASK_NONE_HINT } from '@/entities/fraud-case';
import { maskRegionOfDrag, type MaskRegion } from '../model/investigations';
import type { ExternalPostForm } from '../model/use-external-post-form';
import { CapturePreview } from './CapturePreview';

/** 서버와 화면 검사가 받는 가릴 자리의 수(maskRegionsValid) */
const MASK_REGIONS_MAX = 20;
const PERCENT = { width: 100, height: 100 };

export type CaptureFieldProps = Pick<ExternalPostForm, 'draft' | 'edit'>;

export function CaptureField({ draft, edit }: CaptureFieldProps) {
  const id = useId();
  const { capture, regions } = draft;
  const bitmap = useCaptureBitmap(capture);
  const addRegion = (region: MaskRegion) => edit({ regions: [...regions, region].slice(0, MASK_REGIONS_MAX) });

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    // 앞 캡처의 가릴 자리는 새 그림의 다른 곳을 가리므로 함께 비운다
    edit({ capture: { name: file.name, type: file.type, sizeBytes: file.size, bytes }, regions: [] });
  };

  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="field">
        <label className="label" htmlFor={`${id}-f`}>화면 캡처(필수)</label>
        <input
          key={capture ? 'picked' : 'empty'}
          className="input"
          style={{ paddingBlock: 10 }}
          id={`${id}-f`}
          type="file"
          accept="image/png,image/jpeg,application/pdf"
          aria-describedby={`${id}-fh`}
          onChange={(e) => void pick(e.target.files?.[0])}
        />
        <span className="hint" id={`${id}-fh`}>{capture ? `고른 파일: ${capture.name}` : 'PNG·JPEG·PDF, 10MB까지 한 장. 원본은 바꾸지 않습니다'}</span>
      </div>
      {capture && !bitmap ? <p className="t-xs muted">미리보기를 그릴 수 없는 파일입니다. PDF는 가린 사본을 만들지 않으므로 볼 수 있는 사본이 없습니다.</p> : null}
      {bitmap ? (
        <>
          <span className="label">가릴 자리</span>
          <span className="hint">연락처·계좌·채팅 링크 위를 끌어 상자를 그립니다. 등록하면 그 자리를 칠한 사본만 볼 수 있습니다</span>
          <CapturePreview bitmap={bitmap} regions={regions} onRegion={addRegion} />
          {regions.length === 0 ? <p className="t-xs muted">{MASK_NONE_HINT}</p> : null}
          <ul className="col" style={{ gap: 4 }} aria-label="가릴 자리">
            {regions.map((r, i) => (
              <li key={`${i}-${r.x}-${r.y}`} className="row between t-sm" style={{ gap: 8 }}>
                <span>{i + 1}번 상자 · 왼쪽 {percent(r.x)} · 위 {percent(r.y)}</span>
                <button className="btn btn-text btn-sm" type="button" aria-label={`${i + 1}번 상자 지우기`} onClick={() => edit({ regions: regions.filter((_, j) => j !== i) })}>지우기</button>
              </li>
            ))}
          </ul>
          {regions.length < MASK_REGIONS_MAX ? <TypedRegion onRegion={addRegion} /> : <p className="t-xs muted">가릴 자리는 {MASK_REGIONS_MAX}개까지 둘 수 있습니다</p>}
        </>
      ) : null}
    </div>
  );
}

const percent = (ratio: number): string => `${Math.round(ratio * 100)}%`;

/** 고른 그림의 미리보기 비트맵. 파일의 주소를 img에 넣지 않고 비트맵으로 읽어 canvas에 그린다(CodeQL js/xss-through-dom) */
function useCaptureBitmap(capture: CaptureFieldProps['draft']['capture']): ImageBitmap | null {
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  useEffect(() => {
    let isStale = false;
    let made: ImageBitmap | null = null;
    const read = async () => {
      if (!capture?.bytes || !capture.type.startsWith('image/')) return;
      try {
        made = await createImageBitmap(new Blob([capture.bytes as BlobPart], { type: capture.type }));
      } catch {
        // 이미지로 읽히지 않는 파일은 미리보기 없이 둔다(형식은 등록 검사와 서버가 거른다)
        return;
      }
      if (isStale) made.close();
      else setBitmap(made);
    };
    void read();
    return () => {
      isStale = true;
      made?.close();
      setBitmap(null);
    };
  }, [capture]);
  return bitmap;
}

const FIELDS = [
  { key: 'x', label: '왼쪽(%)' },
  { key: 'y', label: '위(%)' },
  { key: 'w', label: '너비(%)' },
  { key: 'h', label: '높이(%)' },
] as const;
const NO_NUMBERS = { x: '', y: '', w: '', h: '' };

/** 끌 수 없는 사람이 쓰는 숫자 입력. 그림의 크기에 대한 백분율이다 */
function TypedRegion({ onRegion }: { onRegion(region: MaskRegion): void }) {
  const [text, setText] = useState(NO_NUMBERS);
  const [error, setError] = useState('');
  const add = () => {
    const [x, y, w, h] = FIELDS.map((f) => (text[f.key].trim() === '' ? Number.NaN : Number(text[f.key]))) as [number, number, number, number];
    const region = [x, y, w, h].every((n) => n >= 0 && n <= 100) ? maskRegionOfDrag({ x, y }, { x: x + w, y: y + h }, PERCENT) : null;
    if (!region) return setError('0~100 사이의 숫자로 적고, 너비와 높이는 0보다 크게 적어 주세요');
    setError('');
    setText(NO_NUMBERS);
    onRegion(region);
  };
  return (
    <details>
      <summary className="t-sm fraud-summary">숫자로 상자 두기</summary>
      <div className="col" style={{ gap: 8, marginTop: 8 }}>
        <div className="fraud-mask-inputs">
          {FIELDS.map((f) => (
            <label key={f.key} className="field">
              <span className="label">{f.label}</span>
              <input className="input input-sm" inputMode="decimal" value={text[f.key]} onChange={(e) => setText({ ...text, [f.key]: e.target.value })} />
            </label>
          ))}
        </div>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} onClick={add}>상자 더하기</button>
      </div>
    </details>
  );
}
