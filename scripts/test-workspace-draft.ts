import assert from "node:assert/strict";
import { changeDraftFormat, createDraftEditor, draftBody, hasDraftChanges, hasOtherDraftMedia } from "../client/src/lib/workspace-draft.js";

const id = "10a256ee-93d2-45ae-a83b-60428beb0c49";
const images = ["https://cdn.example.invalid/2.png", "https://cdn.example.invalid/1.png", "https://cdn.example.invalid/3.png"];
const draft = createDraftEditor(id, "test", {
  id, created_at: "2026-12-29", revision: 7, caption: "Test", format: "feed", image_url: images[0], image_urls: images,
});
assert.equal(draft.revision, 7);
const story = changeDraftFormat(draft, "story");
assert.deepEqual(story.imageUrls, [images[0]]);
assert.equal(hasOtherDraftMedia(story), true);

const restored = changeDraftFormat(story, "feed");
assert.deepEqual(draftBody(restored).image_urls, images);
assert.equal(hasOtherDraftMedia(restored), false);
assert.equal(hasDraftChanges(restored), false);

const video = "https://cdn.example.invalid/story.mp4";
const storyWithVideo = { ...story, imageUrls: [], videoUrl: video };
const feed = changeDraftFormat(storyWithVideo, "feed");
assert.deepEqual(draftBody(feed).image_urls, images);
assert.equal(draftBody(feed).video_url, null);
assert.equal(hasOtherDraftMedia(feed), true);
assert.equal(hasDraftChanges(feed), true);
assert.equal(changeDraftFormat(feed, "story").videoUrl, video);
assert.deepEqual(changeDraftFormat(changeDraftFormat(feed, "reel"), "feed").imageUrls, images);
assert.deepEqual(changeDraftFormat({ ...story, imageUrls: [] }, "feed").imageUrls, images);
assert.deepEqual(changeDraftFormat(changeDraftFormat({ ...story, imageUrls: [] }, "feed"), "story").imageUrls, []);
console.log("PASS media survives format switches in order and save detects inactive media");
