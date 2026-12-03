const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const core = require("../content/core.js");

(async () => {
  // 1. Verify MD5 and SHA-256 helpers match Node's native crypto.
  for (const s of ["", "hello", "2015063000000001apple143566028812345678", "知译 PaperLoom 测试 🧬"]) {
    assert.equal(core.md5(s), crypto.createHash("md5").update(s, "utf8").digest("hex"));
    assert.equal(await core.sha256Hex(s), crypto.createHash("sha256").update(s, "utf8").digest("hex"));
  }
  assert.equal(core.youdaoInput("short text"), "short text");
  const longText = "A".repeat(25);
  assert.equal(core.youdaoInput(longText), "AAAAAAAAAA25AAAAAAAAAA");

  // 2. Verify provider endpoints & payloads.
  assert.equal(
    core.geminiEndpoint("https://generativelanguage.googleapis.com", "gemini-2.5-flash"),
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
  );
  assert.equal(
    core.claudeEndpoint("https://api.anthropic.com"),
    "https://api.anthropic.com/v1/messages"
  );
  assert.equal(core.deeplEndpoint("", "abc123:fx"), "https://api-free.deepl.com/v2/translate");
  assert.equal(core.deeplEndpoint("", "abc123pro"), "https://api.deepl.com/v2/translate");

  // 3. Verify all new providers in ReadingView.translate().
  let currentSettings = { provider: "google_free" };
  let lastFetch = null;
  let fetchResponse = null;
  const realm = {
    AbortController,
    DOMException,
    setTimeout,
    clearTimeout,
    crypto: globalThis.crypto,
    fetch: async (url, options) => {
      lastFetch = { url, options };
      return fetchResponse(url, options);
    }
  };
  const context = {
    ReteroCore: core,
    URL,
    URLSearchParams,
    crypto: globalThis.crypto,
    Zotero: {
      Prefs: { get: () => JSON.stringify(currentSettings) },
      getMainWindow: () => realm,
      Utilities: { Internal: { md5: (s) => crypto.createHash("md5").update(s).digest("hex") } },
      File: { putContentsAsync: async () => {} }
    },
    Services: {
      logins: {
        findLogins: (_host, _submit, realmName) => [{ username: "api", password: realmName === "deepl" ? "dl-key:fx" : "secret-key" }]
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync("content/plugin.js", "utf8") + "\nthis.View=ReadingView;", context);
  const view = new context.View({ _iframeWindow: { document: { defaultView: {} } } }, "");
  view.cachePath = "/fake/cache.json";

  const makePara = (id, text) => {
    view.invalidateConfigCache();
    const p = { id, text };
    view.paragraphs.push(p);
    const zh = { textContent: "", hidden: true, classList: { add() {}, remove() {} } };
    view.nodes.set(id, { zh, node: { classList: { add() {} } } });
    return { p, zh };
  };

  // Google free
  currentSettings = { provider: "google_free" };
  fetchResponse = async () => ({
    ok: true,
    json: async () => [[["第一句。", "First sentence."], ["第二句。", "Second sentence."]]]
  });
  let item = makePara("g1", "First sentence. Second sentence.");
  await view.translate(item.p);
  assert.equal(item.zh.textContent, "第一句。第二句。");
  assert.match(lastFetch.url, /translate\.googleapis\.com\/translate_a\/single/);

  // Baidu
  currentSettings = { provider: "baidu", appId: "20201122", base: "https://fanyi-api.baidu.com/api/trans/vip/translate" };
  fetchResponse = async (_url, opts) => {
    const params = new URLSearchParams(opts.body);
    const expectedSign = crypto
      .createHash("md5")
      .update(params.get("appid") + params.get("q") + params.get("salt") + "secret-key")
      .digest("hex");
    assert.equal(params.get("sign"), expectedSign);
    return { ok: true, json: async () => ({ trans_result: [{ dst: "百度译文" }] }) };
  };
  item = makePara("b1", "Baidu test text.");
  await view.translate(item.p);
  assert.equal(item.zh.textContent, "百度译文");

  // Youdao
  currentSettings = { provider: "youdao", appId: "yd-app-id", base: "https://openapi.youdao.com/api" };
  fetchResponse = async (_url, opts) => {
    const params = new URLSearchParams(opts.body);
    assert.equal(params.get("signType"), "v3");
    const expectedSign = crypto
      .createHash("sha256")
      .update(params.get("appKey") + core.youdaoInput(params.get("q")) + params.get("salt") + params.get("curtime") + "secret-key")
      .digest("hex");
    assert.equal(params.get("sign"), expectedSign);
    return { ok: true, json: async () => ({ errorCode: "0", translation: ["有道译文"] }) };
  };
  item = makePara("y1", "Youdao test paragraph.");
  await view.translate(item.p);
  assert.equal(item.zh.textContent, "有道译文");

  // DeepL
  currentSettings = { provider: "deepl" };
  fetchResponse = async (url, opts) => {
    assert.equal(url, "https://api-free.deepl.com/v2/translate");
    assert.equal(opts.headers.Authorization, "DeepL-Auth-Key dl-key:fx");
    return { ok: true, json: async () => ({ translations: [{ text: "DeepL 译文" }] }) };
  };
  item = makePara("d1", "DeepL test.");
  await view.translate(item.p);
  assert.equal(item.zh.textContent, "DeepL 译文");

  // Gemini
  currentSettings = { provider: "gemini", base: "https://generativelanguage.googleapis.com", model: "gemini-2.5-flash" };
  fetchResponse = async (url, opts) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
    assert.equal(opts.headers["x-goog-api-key"], "secret-key");
    assert(!url.includes("secret-key"));
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "Gemini 译文" }] } }] }) };
  };
  item = makePara("gm1", "Gemini test.");
  await view.translate(item.p);
  assert.equal(item.zh.textContent, "Gemini 译文");

  // Claude
  currentSettings = { provider: "claude", base: "https://api.anthropic.com", model: "claude-3-5-haiku-latest" };
  fetchResponse = async (url, opts) => {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    assert.equal(opts.headers["x-api-key"], "secret-key");
    assert.equal(opts.headers["anthropic-version"], "2023-06-01");
    return { ok: true, json: async () => ({ content: [{ type: "text", text: "Claude 译文" }] }) };
  };
  item = makePara("cl1", "Claude test.");
  await view.translate(item.p);
  assert.equal(item.zh.textContent, "Claude 译文");

  // 4. Verify SDT extraction: excluded headers, figure+caption pairing, multi-panel union, cross-block merge, references.
  const mockStructure = {
    catalog: { pages: [{ viewRect: [0, 0, 600, 800] }, { viewRect: [0, 0, 600, 800] }] },
    content: [
      { type: "paragraph", flowClass: "excluded", content: [{ text: "Journal Header 2026" }], anchor: { pageRects: [[0, 40, 760, 560, 780]] } },
      { type: "heading", content: [{ text: "1. Introduction" }], anchor: { pageRects: [[0, 50, 700, 300, 725]] } },
      { type: "paragraph", content: [{ text: "We analyzed single-cell dynamics as shown in Figure 1A and Table 1, which demon-" }], anchor: { pageRects: [[0, 50, 620, 290, 690]] } },
      // Floating multi-panel Figure 1 + Caption sitting in the middle of a sentence
      { type: "image", content: [{ text: "" }], anchor: { pageRects: [[0, 310, 520, 430, 700]] } },
      { type: "image", content: [{ text: "" }], anchor: { pageRects: [[0, 440, 520, 560, 700]] } },
      { type: "caption", content: [{ text: "Figure 1. Multi-panel scRNA-seq overview." }], anchor: { pageRects: [[0, 310, 470, 560, 510]] } },
      { type: "paragraph", content: [{ text: "strates clear clustering across cell types." }], anchor: { pageRects: [[0, 50, 560, 290, 610]] } },
      // Table 1 with caption above
      { type: "caption", content: [{ text: "Table 1. Cohort summary." }], anchor: { pageRects: [[1, 50, 690, 550, 710]] } },
      { type: "table", content: [{ text: "Group N" }], anchor: { pageRects: [[1, 50, 520, 550, 680]] } },
      // References section
      { type: "heading", content: [{ text: "References" }], anchor: { pageRects: [[1, 50, 300, 200, 320]] } },
      { type: "paragraph", reference: true, content: [{ text: "1. Doe J et al. Nature 2025." }], anchor: { pageRects: [[1, 50, 250, 550, 280]] } }
    ]
  };
  const extracted = core.extractDocumentFromSDT(mockStructure);
  assert.equal(extracted.figures.length, 2);
  assert.equal(extracted.figures[0].key, "fig:1");
  assert.equal(extracted.figures[0].crops.length, 1); // Two panels merged into 1 union rect
  assert.deepEqual(extracted.figures[0].crops[0].rect, [302, 512, 568, 708]);
  assert.equal(extracted.figures[1].key, "table:1");
  // Header excluded, figure/table/caption lifted to right pane, split paragraph merged cleanly
  const bodyItems = extracted.items.filter((x) => !x.isReference);
  assert.equal(bodyItems.length, 2); // Heading + merged paragraph
  assert.match(bodyItems[1].text, /which demonstrates clear clustering/);
  assert.deepEqual(bodyItems[1].visualRefs, ["fig:1", "table:1"]);
  const refItems = extracted.items.filter((x) => x.isReference);
  assert.equal(refItems.length, 2); // References heading + ref 1

  const block = (type, text, page, rect, extra = {}) => ({
    type, text, anchor: { pageRects: [[page, ...rect]] }, ...extra
  });
  const layoutRegression = core.extractDocumentFromSDT({
    catalog: mockStructure.catalog,
    content: [
      block("heading", "TITLE", 0, [42, 748, 132, 772]),
      block("heading", "Chromatin Landscapes in Tumor Cells", 0, [42, 706, 430, 738]),
      block("heading", "Open Access", 0, [42, 678, 128, 694]),
      block("heading", "1. Intratumoral Profiles", 0, [42, 653, 245, 670]),
      block("paragraph", "Our joint model identified distinct", 0, [42, 71, 275, 105]),
      block("paragraph", "STAT1 targets associated with treatment response", 0, [315, 677, 550, 735]),
      block("paragraph", "across all cohorts.", 1, [42, 725, 242, 745], { previousPart: [5] }),
      block("heading", "An Unnumbered Scientific Subsection", 1, [42, 695, 283, 718]),
      block("paragraph", "The study used a cross-", 1, [42, 675, 274, 693]),
      block("paragraph", "sectional design to confirm the results.", 1, [42, 650, 274, 666]),
      block("image", "", 1, [42, 360, 271, 595]),
      block("image", "", 1, [315, 360, 560, 595]),
      block("caption", "Figure 1. Left column data.", 1, [42, 316, 271, 344]),
      block("caption", "Figure 2. Right column data.", 1, [315, 316, 560, 344]),
      block("paragraph", "图1显示了队列的结果。", 1, [42, 275, 250, 290]),
      block("heading", "Journal Header 7", 0, [42, 763, 174, 776]),
      block("heading", "Journal Header 8", 1, [42, 763, 174, 776])
    ]
  });
  assert.deepEqual(layoutRegression.items.map((item) => item.text), [
    "Chromatin Landscapes in Tumor Cells",
    "1. Intratumoral Profiles",
    "Our joint model identified distinct STAT1 targets associated with treatment response across all cohorts.",
    "An Unnumbered Scientific Subsection",
    "The study used a cross-sectional design to confirm the results.",
    "图1显示了队列的结果。"
  ]);
  assert.deepEqual(layoutRegression.items[2].parts, [[4], [5], [6]]);
  assert.deepEqual(layoutRegression.figures.map((figure) => figure.nativeRefs), [[[10]], [[11]]]);
  assert.equal(core.joinText("polymer\u00ad", "ization"), "polymerization");

  // Nature-style two-column figure legend regression:
  // Left column has "Fig. 1 | ... a, ... *P < 0.05", right column continues with "b, c, ... d, ... e-g, ... h, ..."
  const natureLegendStructure = {
    catalog: { pages: [{ viewRect: [0, 0, 600, 800] }] },
    content: [
      block("image", "", 0, [40, 520, 560, 740]),
      block("paragraph", "Fig. 1 | Identification of dendritic cells enriched in immunoregulatory molecules. a, Quantification in WT mice. *P < 0.05; **P < 0.01. Data are shown as mean ± s.d.", 0, [40, 390, 290, 505]),
      block("paragraph", "b, c, Heat maps showing UMI counts of selected genes (b) or relative cluster averages (c). d, Differential expression between mregDC and DC1/DC2. e–g, Protein expression levels by CITE-seq. h, Differential gene expression in naive lung.", 0, [310, 395, 560, 505]),
      block("paragraph", "The DC cluster expressed maturation markers such as Cd80, Cd86, Cd40 and Cd83, as well as immunoregulatory genes (Fig. 1c).", 0, [40, 240, 290, 355])
    ]
  };
  const natureRes = core.extractDocumentFromSDT(natureLegendStructure, {
    bodyFontSize: 9.5,
    blocks: { 1: { fontSize: 7.8, smallerThanBody: true }, 2: { fontSize: 7.8, smallerThanBody: true }, 3: { fontSize: 9.5, smallerThanBody: false } }
  });
  assert.equal(natureRes.items.length, 1);
  assert.match(natureRes.items[0].text, /^The DC cluster expressed maturation markers/);
  assert.equal(natureRes.figures.length, 1);
  assert.match(natureRes.figures[0].caption, /Fig\. 1 \|.*b, c, Heat maps.*h, Differential gene expression/);
  assert.equal(core.looksLikeCaptionContinuation("(1) Control group showing baseline expression."), true);
  assert.equal(core.looksLikeCaptionContinuation("（1）对照组基线表达水平。"), true);

  // Cell-style regression: Figure 4 graphic on page 0, Figure 4 caption at BOTTOM of page 1,
  // plus bulleted list "(B) Heatmap... (D) Boxplots... Kruskal-Wallis test." sitting in body flow.
  const cellStructure = {
    catalog: { pages: [{ viewRect: [0, 0, 600, 800] }, { viewRect: [0, 0, 600, 800] }] },
    content: [
      block("image", "", 0, [40, 120, 560, 740]),
      block("paragraph", "Recent studies have suggested LAMP3+ cDCs develop from cDC1 and cDC2 (Figure 4A).", 1, [40, 520, 290, 720]),
      block("list", "(B) Heatmap showing the common markers for distinct cDC subsets.\n(D) Boxplots showing proportions of LAMP3+ cDC subset. Kruskal-Wallis test.", 1, [40, 340, 290, 480]),
      block("paragraph", "Figure 4. Comparison of cDC1- and cDC2-derived LAMP3+ cDCs.", 1, [40, 60, 560, 120])
    ]
  };
  const cellRes = core.extractDocumentFromSDT(cellStructure);
  assert.equal(cellRes.items.length, 1);
  assert.equal(cellRes.figures.length, 1);
  assert.equal(cellRes.figures[0].pageIndex, 0); // Matched full-page Figure 4 on previous page!
  assert.equal(cellRes.figures[0].captionPageIndex, 1);

  // Facing-page next-page figure (e.g. Cell Supp Fig S3: caption on page 0, full-page graphic on page 1)
  const facingNextStructure = {
    catalog: { pages: [{ viewRect: [0, 0, 600, 800] }, { viewRect: [0, 0, 600, 800] }] },
    content: [
      block("paragraph", "Figure S3. Characteristics of major myeloid cell lineages across cancer types.", 0, [40, 60, 560, 140]),
      block("image", "", 1, [40, 100, 560, 740])
    ]
  };
  const facingRes = core.extractDocumentFromSDT(facingNextStructure);
  assert.equal(facingRes.figures.length, 1);
  assert.equal(facingRes.figures[0].key, "fig:S3");
  assert.equal(facingRes.figures[0].pageIndex, 1); // Jumped to next page where the image actually lives!
  assert.equal(facingRes.figures[0].captionPageIndex, 0);

  // Pure vector full-page figure on next page (no SDT 'image' block, only auxiliary panel labels on page 1)
  const vectorFacingStructure = {
    catalog: { pages: [{ viewRect: [0, 0, 600, 800] }, { viewRect: [0, 0, 600, 800] }] },
    content: [
      block("paragraph", "Figure S4. UMAP trajectories of myeloid subclusters.", 0, [40, 60, 560, 130]),
      block("paragraph", "UMAP_1", 1, [120, 110, 180, 125], { flowClass: "auxiliary" }),
      block("paragraph", "UMAP_2", 1, [45, 320, 65, 380], { flowClass: "auxiliary" })
    ]
  };
  const vecFacingRes = core.extractDocumentFromSDT(vectorFacingStructure);
  assert.equal(vecFacingRes.figures[0].pageIndex, 1);
  assert.equal(vecFacingRes.figures[0].captionPageIndex, 0);

  console.log("PASS: 9 providers (MD5/SHA256/endpoints/payloads) + SDT figure pairing & sentence merge");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
