/** The scan under review, persisted so a refresh on Review can restore it. */
import { createStore, del, get, set } from 'idb-keyval';
import { DRAFT_DB, DRAFT_KEY, DRAFT_STORE, type DraftRecord, type Edits } from './schema.ts';

const store = createStore(DRAFT_DB, DRAFT_STORE);

export async function saveDraft(draft: DraftRecord): Promise<void> {
  await set(DRAFT_KEY, draft, store);
}

export async function loadDraft(): Promise<DraftRecord | undefined> {
  const draft = await get<DraftRecord>(DRAFT_KEY, store);
  return draft?.version === 1 ? draft : undefined;
}

/** Updates only the edits (corners, rotation, contrast) of the stored draft. */
export async function saveDraftEdits(edits: Edits): Promise<void> {
  const draft = await loadDraft();
  if (draft) await set(DRAFT_KEY, { ...draft, edits, savedAt: Date.now() }, store);
}

export async function clearDraft(): Promise<void> {
  await del(DRAFT_KEY, store);
}
