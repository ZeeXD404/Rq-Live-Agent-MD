import test from "node:test";
import assert from "node:assert/strict";
import {
  buildVrmCandidateUrls,
  DEFAULT_VRM_MODEL,
  GITHUB_VRM_MODELS,
  normalizeGithubVrmUrl,
  toJsDelivrMirror,
} from "./vrmCatalog";

test("catalog includes 30 unique verified GitHub anime, Genshin Impact, and Chibi VRM models", () => {
  assert.equal(GITHUB_VRM_MODELS.length, 30);
  const ids = new Set(GITHUB_VRM_MODELS.map((m) => m.id));
  const urls = new Set(GITHUB_VRM_MODELS.map((m) => m.url));
  assert.equal(ids.size, GITHUB_VRM_MODELS.length);
  assert.equal(urls.size, GITHUB_VRM_MODELS.length);
  assert.ok(GITHUB_VRM_MODELS.some((m) => m.id === "akane-red-queen"));
  assert.ok(GITHUB_VRM_MODELS.some((m) => m.id === "singer-copper"));

  const genshinModels = GITHUB_VRM_MODELS.filter((m) => m.category === "genshin");
  const chibiModels = GITHUB_VRM_MODELS.filter((m) => m.category === "chibi");
  assert.equal(genshinModels.length, 4);
  assert.equal(chibiModels.length, 6);

  assert.ok(GITHUB_VRM_MODELS.every((m) => m.license.length > 0));
  assert.ok(GITHUB_VRM_MODELS.every((m) => normalizeGithubVrmUrl(m.url) === m.url));
});

test("normalizes GitHub blob URL to raw.githubusercontent.com", () => {
  const blobUrl =
    "https://github.com/madjin/vrm-samples/blob/master/vroid/stable/AvatarSample_A.vrm";
  assert.equal(
    normalizeGithubVrmUrl(blobUrl),
    "https://raw.githubusercontent.com/madjin/vrm-samples/master/vroid/stable/AvatarSample_A.vrm",
  );
});

test("blocks non-https, non-vrm, credentialed, traversal, port, and private IPv4/IPv6 SSRF URLs", () => {
  assert.equal(normalizeGithubVrmUrl("javascript:alert(1)"), null);
  assert.equal(normalizeGithubVrmUrl("http://localhost:3000/test.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://127.0.0.1/model.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://169.254.169.254/latest.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://[::1]/model.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://[::]/model.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://[fe80::1]/model.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://[fd00::1]/model.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://user:pass@raw.githubusercontent.com/a/b/c/m.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://raw.githubusercontent.com:8443/a/b/c/m.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://raw.githubusercontent.com/a/b/c/../secret.vrm"), null);
  assert.equal(normalizeGithubVrmUrl("https://raw.githubusercontent.com/a/b/c/file.png"), null);
});

test("builds jsDelivr mirror and proxy fallback URLs", () => {
  assert.equal(DEFAULT_VRM_MODEL.id, "genshin-klee");
  const mirror = toJsDelivrMirror(DEFAULT_VRM_MODEL.url);
  assert.ok(mirror?.startsWith("https://cdn.jsdelivr.net/gh/"));
  const candidates = buildVrmCandidateUrls(DEFAULT_VRM_MODEL.url);
  assert.equal(candidates.length, 3);
  assert.ok(candidates[2].startsWith("/api/vrm-proxy?url="));
});
