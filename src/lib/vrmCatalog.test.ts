import test from "node:test";
import assert from "node:assert/strict";
import {
  buildVrmCandidateUrls,
  DEFAULT_VRM_MODEL,
  normalizeGithubVrmUrl,
  toJsDelivrMirror,
} from "./vrmCatalog";

test("normalizes GitHub blob URL to raw.githubusercontent.com", () => {
  const blobUrl =
    "https://github.com/madjin/vrm-samples/blob/master/vroid/stable/AvatarSample_A.vrm";
  assert.equal(
    normalizeGithubVrmUrl(blobUrl),
    "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_A.vrm",
  );
});

test("blocks non-https, non-vrm, and private SSRF URLs", () => {
  assert.equal(normalizeGithubVrmUrl("javascript:alert(1)"), null);
  assert.equal(normalizeGithubVrmUrl("http://localhost:3000/test.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://127.0.0.1/model.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://raw.githubusercontent.com/a/b/c/file.png"), null);
});

test("builds jsDelivr mirror and proxy fallback URLs", () => {
  const mirror = toJsDelivrMirror(DEFAULT_VRM_MODEL.url);
  assert.ok(mirror?.startsWith("https://cdn.jsdelivr.net/gh/"));
  const candidates = buildVrmCandidateUrls(DEFAULT_VRM_MODEL.url);
  assert.equal(candidates.length, 3);
  assert.ok(candidates[2].startsWith("/api/vrm-proxy?url="));
});
