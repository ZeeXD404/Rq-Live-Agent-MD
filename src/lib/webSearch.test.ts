import test from "node:test";
import assert from "node:assert/strict";
import {
  createSlidingWindowLimiter,
  decodeXmlEntities,
  extractDomainLabel,
  extractGroundedSources,
  formatSearchToolSummary,
  parseGoogleNewsRss,
  parseOgImagesFromHtml,
  parseSafePublicUrl,
  parseWikimediaImages,
  parseWikipediaPageImages,
  parseWikipediaSearchResults,
  rankRelevantSearchImages,
  sanitizeCitationUrl,
  sanitizeImageUrl,
  sanitizeSearchQuery,
} from "./webSearch.ts";

test("sanitizeSearchQuery trims, collapses whitespace, strips control chars, and rejects empty", () => {
  assert.equal(sanitizeSearchQuery(""), null);
  assert.equal(sanitizeSearchQuery("a"), null);
  assert.equal(sanitizeSearchQuery("   \u0000\u0007  "), null);
  assert.equal(sanitizeSearchQuery(123), null);
  assert.equal(
    sanitizeSearchQuery("  berita\u0000 teknologi   terbaru\nhari ini  "),
    "berita teknologi terbaru hari ini",
  );
  assert.equal(sanitizeSearchQuery("x".repeat(400), 120)?.length, 120);
});

test("parseSafePublicUrl accepts valid public HTTPS URLs and blocks private/internal targets", () => {
  assert.equal(
    parseSafePublicUrl("https://www.nasa.gov/missions/")?.toString(),
    "https://www.nasa.gov/missions/",
  );
  assert.equal(
    parseSafePublicUrl("https://arxiv.org:443/abs/2401.00001")?.hostname,
    "arxiv.org",
  );

  const blocked = [
    "http://example.com",
    "javascript:alert(1)",
    "data:text/html,<h1>hi</h1>",
    "https://user:pass@example.com",
    "https://example.com:8080/api",
    "https://localhost/admin",
    "https://127.0.0.1/secret",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.1/internal",
    "https://172.16.5.10/",
    "https://192.168.1.1/",
    "https://100.64.0.1/",
    "https://[::1]/",
    "https://[fe80::1]/",
    "https://[fc00::1]/",
    "https://[ff02::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://printer.local/",
    "https://service.internal/",
    "https://2130706433/",
    "https://0x7f000001/",
    "https://127.1/",
    "https://10.0.1/",
    "https://intranet/",
    "",
  ];
  for (const candidate of blocked) {
    assert.equal(
      parseSafePublicUrl(candidate),
      null,
      `Expected blocked URL to be rejected: ${candidate}`,
    );
  }
});

test("sanitizeCitationUrl rejects unsafe schemes and credentials", () => {
  assert.equal(sanitizeCitationUrl("https://example.com/a"), "https://example.com/a");
  assert.equal(sanitizeCitationUrl("http://example.com/b"), "http://example.com/b");
  assert.equal(sanitizeCitationUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeCitationUrl("data:text/plain,abc"), null);
  assert.equal(sanitizeCitationUrl("https://u:p@example.com"), null);
});

test("extractGroundedSources deduplicates url_citation annotations and preserves order", () => {
  const steps = [
    { type: "google_search_result", result: [] },
    {
      type: "model_output",
      content: [
        {
          type: "text",
          text: "Hasil ringkas.",
          annotations: [
            {
              type: "url_citation",
              url: "https://www.reuters.com/world/item-1",
              title: "Reuters Report",
            },
            {
              type: "url_citation",
              url: "https://www.reuters.com/world/item-1",
              title: "Duplicate Reuters",
            },
            {
              type: "url_citation",
              url: "javascript:alert(1)",
              title: "Evil",
            },
            {
              type: "url_citation",
              url: "https://example.org/deep-dive",
            },
            {
              type: "place_citation",
              url: "https://maps.google.com/?q=x",
            },
          ],
        },
      ],
    },
  ];

  const sources = extractGroundedSources(steps);
  assert.equal(sources.length, 2);
  assert.deepEqual(sources[0], {
    title: "Reuters Report",
    url: "https://www.reuters.com/world/item-1",
    domain: "reuters.com",
  });
  assert.deepEqual(sources[1], {
    title: "example.org",
    url: "https://example.org/deep-dive",
    domain: "example.org",
  });
  assert.equal(extractDomainLabel("https://www.github.com/ZeeXD404/Rq-Live"), "github.com");
});

test("formatSearchToolSummary compacts whitespace and caps long text cleanly", () => {
  const short = formatSearchToolSummary("  Halo\n  dunia  ");
  assert.equal(short, "Halo dunia");

  const longInput = "kata ".repeat(400);
  const summary = formatSearchToolSummary(longInput, 100);
  assert.ok(summary.length <= 102);
  assert.ok(summary.endsWith("…"));
});

test("createSlidingWindowLimiter enforces max calls per rolling window", () => {
  const limiter = createSlidingWindowLimiter(2, 1000);
  assert.equal(limiter.tryAcquire(100), true);
  assert.equal(limiter.tryAcquire(500), true);
  assert.equal(limiter.tryAcquire(900), false);
  assert.equal(limiter.tryAcquire(1101), true);
  limiter.reset();
  assert.equal(limiter.tryAcquire(1102), true);
});

test("parseGoogleNewsRss extracts safe real-time headlines, publishers, and dates", () => {
  const sampleXml = `
    <rss><channel>
      <item>
        <title><![CDATA[Misi NASA &amp; SpaceX Berhasil Meluncur - Kompas]]></title>
        <link>https://news.google.com/rss/articles/abc123?oc=5</link>
        <pubDate>Fri, 01 Jan 2027 08:00:00 GMT</pubDate>
        <source url="https://www.kompas.com">Kompas</source>
      </item>
      <item>
        <title>Bad Scheme</title>
        <link>javascript:alert(1)</link>
      </item>
    </channel></rss>
  `;
  const parsed = parseGoogleNewsRss(sampleXml, 5);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, "Misi NASA & SpaceX Berhasil Meluncur - Kompas");
  assert.equal(parsed[0].domain, "Kompas");
  assert.equal(parsed[0].url, "https://news.google.com/rss/articles/abc123?oc=5");
  assert.equal(decodeXmlEntities("&quot;Red&quot; &amp; &#39;Queen&#39;"), '"Red" & \'Queen\'');
});

test("parseWikipediaSearchResults cleans highlight markup and builds canonical URLs", () => {
  const payload = {
    query: {
      search: [
        {
          title: "Jensen Huang",
          snippet: "<span class=\"searchmatch\">Jensen Huang</span> adalah CEO &amp; pendiri Nvidia.",
        },
      ],
    },
  };
  const results = parseWikipediaSearchResults(payload, "id", 3);
  assert.equal(results.length, 1);
  assert.equal(results[0].url, "https://id.wikipedia.org/wiki/Jensen_Huang");
  assert.equal(results[0].snippet, "Jensen Huang adalah CEO & pendiri Nvidia.");
});

test("sanitizeImageUrl blocks unsafe schemes, private IPs, svgs, and tracking pixels", () => {
  assert.equal(sanitizeImageUrl("https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg"), "https://upload.wikimedia.org/wikipedia/commons/a/a9/Example.jpg");
  assert.equal(sanitizeImageUrl("http://upload.wikimedia.org/test.jpg"), null);
  assert.equal(sanitizeImageUrl("https://127.0.0.1/image.png"), null);
  assert.equal(sanitizeImageUrl("data:image/png;base64,abc"), null);
  assert.equal(sanitizeImageUrl("https://example.com/icon.svg"), null);
  assert.equal(sanitizeImageUrl("https://example.com/pixel/1x1.png"), null);
});

test("parseWikimediaImages and parseWikipediaPageImages filter valid high-res photos", () => {
  const commons = {
    query: {
      pages: {
        "1": {
          title: "File:Eiffel_Tower_Paris.jpg",
          imageinfo: [
            {
              url: "https://upload.wikimedia.org/wikipedia/commons/a/a8/Tour_Eiffel.jpg",
              thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a8/Tour_Eiffel.jpg/480px-Tour_Eiffel.jpg",
              mime: "image/jpeg",
              width: 1200,
              height: 1600,
              descriptionurl: "https://commons.wikimedia.org/wiki/File:Eiffel_Tower_Paris.jpg",
            },
          ],
        },
        "2": {
          title: "File:Tiny_Icon.svg",
          imageinfo: [
            {
              url: "https://upload.wikimedia.org/wikipedia/commons/t/tiny.svg",
              mime: "image/svg+xml",
              width: 64,
              height: 64,
            },
          ],
        },
      },
    },
  };
  const parsedCommons = parseWikimediaImages(commons, 4);
  assert.equal(parsedCommons.length, 1);
  assert.equal(parsedCommons[0].title, "Eiffel Tower Paris");
  assert.equal(parsedCommons[0].domain, "commons.wikimedia.org");

  const wiki = {
    query: {
      pages: {
        "10": {
          title: "Menara Eiffel",
          thumbnail: {
            source: "https://upload.wikimedia.org/wikipedia/commons/thumb/eiffel.jpg",
            width: 480,
            height: 640,
          },
          original: {
            source: "https://upload.wikimedia.org/wikipedia/commons/eiffel.jpg",
          },
        },
      },
    },
  };
  const parsedWiki = parseWikipediaPageImages(wiki, "id", 4);
  assert.equal(parsedWiki.length, 1);
  assert.equal(parsedWiki[0].sourceUrl, "https://id.wikipedia.org/wiki/Menara_Eiffel");
});

test("parseOgImagesFromHtml resolves relative public og:image safely", () => {
  const html = `
    <html><head>
      <meta property="og:image" content="/assets/hero.jpg" />
      <meta name="twitter:image" content="https://127.0.0.1/secret.png" />
    </head></html>
  `;
  const imgs = parseOgImagesFromHtml(html, "https://example.org/article/1", 3);
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].url, "https://example.org/assets/hero.jpg");
  assert.equal(imgs[0].domain, "example.org");
});

test("rankRelevantSearchImages drops unrelated cross-wiki images and ranks exact phrase matches first", () => {
  const candidates = [
    {
      url: "https://upload.wikimedia.org/gamelan.jpg",
      thumbUrl: "https://upload.wikimedia.org/gamelan-t.jpg",
      title: "Gamelan",
      sourceUrl: "https://en.wikipedia.org/wiki/Gamelan",
      domain: "en.wikipedia.org",
    },
    {
      url: "https://upload.wikimedia.org/carla.jpg",
      thumbUrl: "https://upload.wikimedia.org/carla-t.jpg",
      title: "Pricilia Carla Yules",
      sourceUrl: "https://en.wikipedia.org/wiki/Pricilia_Carla_Yules",
      domain: "en.wikipedia.org",
    },
    {
      url: "https://upload.wikimedia.org/gustave.jpg",
      thumbUrl: "https://upload.wikimedia.org/gustave-t.jpg",
      title: "Gustave Eiffel",
      sourceUrl: "https://id.wikipedia.org/wiki/Gustave_Eiffel",
      domain: "id.wikipedia.org",
    },
    {
      url: "https://upload.wikimedia.org/eiffel.jpg",
      thumbUrl: "https://upload.wikimedia.org/eiffel-t.jpg",
      title: "Menara Eiffel",
      sourceUrl: "https://id.wikipedia.org/wiki/Menara_Eiffel",
      domain: "id.wikipedia.org",
    },
    {
      url: "https://upload.wikimedia.org/eiffel_night.jpg",
      thumbUrl: "https://upload.wikimedia.org/eiffel_night-t.jpg",
      title: "Eiffel Tower Paris night",
      sourceUrl: "https://commons.wikimedia.org/wiki/File:Eiffel_Tower_Paris_night.jpg",
      domain: "commons.wikimedia.org",
    },
  ];
  const ranked = rankRelevantSearchImages(candidates, "Menara Eiffel", 6);
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].title, "Menara Eiffel");
  assert.ok(!ranked.some((item) => item.title === "Gamelan"));
  assert.ok(!ranked.some((item) => item.title === "Pricilia Carla Yules"));
});


