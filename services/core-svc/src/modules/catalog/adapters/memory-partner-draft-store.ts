// 메모리 임시저장(시험용). 규칙은 Drizzle 저장소와 같고, 같은 계약 시험을 둘 다 지난다(test/partner-draft-contract.ts).
import { DRAFT_IMAGES_MAX, DRAFTS_PER_ACCOUNT, type DraftOwner, type DraftWrite, type PartnerDraftHead, type PartnerDraftImage, type PartnerDraftStore, type PartnerDraftValue } from '../domain/partner-draft.js';

interface Row {
  owner: DraftOwner;
  head: PartnerDraftHead;
  content: string;
}

interface ImageRow {
  draft: string;
  image: PartnerDraftImage;
  isStored: boolean;
  isDiscarded: boolean;
}

const keyOf = (o: DraftOwner, draftId: string) => `${o.promoterId}/${o.accountId}/${draftId}`;

export class MemoryPartnerDraftStore implements PartnerDraftStore {
  readonly #rows = new Map<string, Row>();
  readonly #images = new Map<string, ImageRow>();

  async list(owner: DraftOwner): Promise<PartnerDraftHead[]> {
    return this.#mine(owner).map((r) => ({ ...r.head })).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async read(owner: DraftOwner, draftId: string) {
    const row = this.#rows.get(keyOf(owner, draftId));
    return row ? { head: { ...row.head }, content: JSON.parse(row.content) as Record<string, unknown>, images: this.#live(keyOf(owner, draftId)) } : undefined;
  }

  async write(owner: DraftOwner, draftId: string, base: number, { content, imageKeys, ...value }: PartnerDraftValue, now: Date): Promise<DraftWrite> {
    const current = this.#rows.get(keyOf(owner, draftId));
    if (!current && base !== 0) return { kind: 'not-found' };
    if (current && current.head.version !== base) return { kind: 'stale' };
    if (!current && this.#mine(owner).length >= DRAFTS_PER_ACCOUNT) return { kind: 'limit' };
    const head = { draftId, ...value, version: base + 1, updatedAt: now };
    this.#rows.set(keyOf(owner, draftId), { owner, head, content: JSON.stringify(content) });
    for (const row of this.#images.values()) if (row.draft === keyOf(owner, draftId) && row.isStored && !imageKeys.includes(row.image.imageKey)) row.isDiscarded = true;
    return { kind: 'saved', head: { ...head }, images: this.#live(keyOf(owner, draftId)) };
  }

  async remove(owner: DraftOwner, draftId: string): Promise<boolean> {
    return this.#rows.delete(keyOf(owner, draftId));
  }

  async reserveImage(owner: DraftOwner, draftId: string, image: PartnerDraftImage): Promise<'ok' | 'not-found' | 'limit'> {
    const draft = keyOf(owner, draftId);
    if (!this.#rows.has(draft)) return 'not-found';
    if (this.#live(draft).filter((x) => x.imageKey !== image.imageKey).length >= DRAFT_IMAGES_MAX) return 'limit';
    this.#images.set(image.id, { draft, image, isStored: false, isDiscarded: false });
    return 'ok';
  }

  async storeImage(owner: DraftOwner, draftId: string, imageId: string): Promise<boolean> {
    const draft = keyOf(owner, draftId);
    const row = this.#images.get(imageId);
    if (!row || !this.#rows.has(draft)) return false;
    for (const old of this.#images.values()) if (old.draft === draft && old.isStored && old.image.imageKey === row.image.imageKey) old.isDiscarded = true;
    row.isStored = true;
    return true;
  }

  async image(owner: DraftOwner, draftId: string, imageKey: string): Promise<PartnerDraftImage | undefined> {
    return this.#rows.has(keyOf(owner, draftId)) ? this.#live(keyOf(owner, draftId)).find((x) => x.imageKey === imageKey) : undefined;
  }

  async discardedImages(owner: DraftOwner, draftId: string): Promise<string[]> {
    const draft = keyOf(owner, draftId);
    return [...this.#images.values()].filter((r) => r.draft === draft && r.isStored && (r.isDiscarded || !this.#rows.has(draft))).map((r) => r.image.id);
  }

  async forgetImage(_owner: DraftOwner, imageId: string): Promise<void> {
    this.#images.delete(imageId);
  }

  #live(draft: string): PartnerDraftImage[] {
    return [...this.#images.values()].filter((r) => r.draft === draft && r.isStored && !r.isDiscarded).map((r) => ({ ...r.image }));
  }

  #mine(owner: DraftOwner): Row[] {
    return [...this.#rows.values()].filter((r) => r.owner.accountId === owner.accountId && r.owner.promoterId === owner.promoterId);
  }
}
