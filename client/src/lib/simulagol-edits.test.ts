import assert from "node:assert/strict";
import test from "node:test";
import type { EditorialDraft } from "@shared/simulagol-editorial";
import { editDraft, editorialConflict, editorialForbidden, keepEdits } from "./simulagol-edits.ts";

const draft: EditorialDraft = {
  id: "1", article_id: "a", revision: 1, category: "news", competition: "league", headline: "Fixture",
  caption: "Initial", artwork_url: null, custom_artwork_url: null, state: "review", error_message: null,
  updated_at: "2026-01-01T12:00:00Z",
};

test("an edited draft stays tied to its original revision until the reviewer accepts the update", () => {
  const file = new File(["fixture"], "image.png");
  const edit = editDraft(draft, "Local caption", file)!;
  assert.equal(editorialConflict(edit, { ...draft }), false);
  assert.equal(editorialConflict(edit), true);
  assert.equal(editorialConflict(edit, { ...draft, state: "sending" }), true);
  const current = { ...draft, revision: 2, caption: "Remote caption" };
  assert.equal(editorialConflict(edit, current), true);
  const kept = keepEdits(edit, current)!;
  assert.equal(kept.caption, "Local caption");
  assert.equal(kept.image, file);
  assert.equal(kept.original, current);
  assert.equal(editorialConflict(kept, current), false);
});

test("replacing artwork alone preserves another editor's latest caption", () => {
  const file = new File(["fixture"], "image.png");
  const current = { ...draft, caption: "Remote caption" };
  const kept = keepEdits(editDraft(draft, draft.caption, file)!, current)!;
  assert.equal(kept.caption, current.caption);
  assert.equal(kept.image, file);
  assert.equal(editDraft(current, kept.caption), undefined);
});

test("only a 403 is an access denial", () => {
  assert.equal(editorialForbidden(new Error("403: Not allowed")), true);
  assert.equal(editorialForbidden(Object.assign(new Error("Denied"), { status: 403 })), true);
  assert.equal(editorialForbidden(new Error("503: Unavailable")), false);
  assert.equal(editorialForbidden(new TypeError("Failed to fetch")), false);
  assert.equal(editorialForbidden(null), false);
});
