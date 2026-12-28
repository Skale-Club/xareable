import assert from "node:assert/strict";
import test from "node:test";
import { connectedIds, reviewFailure, scheduledTime } from "./autopilot-review.ts";

test("saving removes disconnected accounts without changing the editor's original selection", () => {
  const original = ["gone", "active"];
  assert.deepEqual(connectedIds(original, [{ id: "active" }, { id: "new" }]), ["active"]);
  assert.deepEqual(connectedIds(original, []), []);
  assert.deepEqual(original, ["gone", "active"]);
});

test("the same local time on either side of a DST change has distinct offsets", () => {
  const zone = "America/New_York";
  const early = scheduledTime("2026-11-01T05:30:00Z", "en-US", zone);
  const late = scheduledTime("2026-11-01T06:30:00Z", "en-US", zone);
  assert.match(early, /01:30.*GMT-4.*America\/New_York/);
  assert.match(late, /01:30.*GMT-5.*America\/New_York/);
  assert.match(scheduledTime("2026-11-01T06:30:00Z", "en"), /UTC/);
  assert.match(scheduledTime("2026-11-01T06:30:00Z", "en", "invalid"), /06:30:00 GMT/);
});

test("approval separates HTTP success from publication results, including mixed platform outcomes", () => {
  assert.equal(reviewFailure(null), undefined);
  assert.equal(reviewFailure({ item: { status: "approved" } }), undefined);
  assert.equal(reviewFailure({ item: { status: "published", error_message: null } }), undefined);
  assert.deepEqual(reviewFailure({ item: { status: "failed", error_message: "Disconnected" } }),
    { status: "failed", message: "Disconnected" });
  assert.equal(reviewFailure({ item: { status: "published", error_message: "One platform refused" } })?.status, "partial");
  assert.equal(reviewFailure({ status: "unknown" })?.status, "unknown");
});
