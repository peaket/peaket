// SCR-070 게시물 캡처: 고른 파일, 미리보기 비트맵, 가릴 자리(끌기와 좌표 입력).
import { useState } from 'react';
import { maskRegionOfDrag, type ExternalPostFormInput, type MaskRegion } from './investigations';

/** 서버와 화면 검사가 받는 가릴 자리의 수(maskRegionsValid) */
const MASK_REGIONS_MAX = 20;

export type MaskField = 'x' | 'y' | 'w' | 'h';

export function useCapturePick(setMessage: (text: string) => void) {
  const [capture, setCapture] = useState<ExternalPostFormInput['capture'] | null>(null);
  // 캡처 미리보기는 고른 파일의 주소를 img에 넣지 않고 비트맵으로 읽어 canvas에 그린다(CodeQL js/xss-through-dom, CIFIX 2.5)
  const [preview, setPreview] = useState<ImageBitmap | null>(null);
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const [regions, setRegions] = useState<MaskRegion[]>([]);
  const [maskInput, setMaskInput] = useState({ x: '', y: '', w: '', h: '' });

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    setCapture({ name: file.name, type: file.type, sizeBytes: file.size, bytes });
    if (file.type.startsWith('image/')) {
      try {
        const bitmap = await createImageBitmap(file);
        preview?.close();
        setImageSize({ width: bitmap.width, height: bitmap.height });
        setPreview(bitmap);
        return;
      } catch {
        // 이미지로 읽히지 않는 파일은 미리보기 없이 둔다(형식은 등록 검사 externalPostIssues와 서버가 거른다)
      }
    }
    preview?.close();
    setPreview(null);
    setImageSize({ width: 0, height: 0 });
  };

  const addRegion = (region: MaskRegion) => setRegions((xs) => [...xs, region].slice(0, MASK_REGIONS_MAX));

  const addTypedRegion = () => {
    const x = Number(maskInput.x);
    const y = Number(maskInput.y);
    const w = Number(maskInput.w);
    const h = Number(maskInput.h);
    if (![x, y, w, h].every(Number.isFinite) || imageSize.width <= 0 || imageSize.height <= 0) {
      setMessage('가림 좌표는 0~1 비율로 넣어 주세요');
      return;
    }
    const region = maskRegionOfDrag(
      { x: x * imageSize.width, y: y * imageSize.height },
      { x: (x + w) * imageSize.width, y: (y + h) * imageSize.height },
      imageSize,
    );
    if (!region) {
      setMessage('가로·세로가 0보다 큰 상자만 넣을 수 있습니다');
      return;
    }
    addRegion(region);
  };

  return {
    capture,
    preview,
    regions,
    maskInput,
    setMaskField: (field: MaskField, value: string) => setMaskInput((v) => ({ ...v, [field]: value })),
    pick,
    addRegion,
    addTypedRegion,
    /** 등록한 뒤 비운다. 좌표 칸에 적은 글은 남긴다 */
    clear: () => {
      setRegions([]);
      setCapture(null);
      preview?.close();
      setPreview(null);
    },
  };
}

export type CapturePick = ReturnType<typeof useCapturePick>;
