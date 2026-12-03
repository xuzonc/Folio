const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const core = require("../content/core.js");

function createMockElement(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    dataset: {},
    style: {},
    attributes: new Map(),
    classList: {
      _set: new Set(),
      add(...cls) { cls.forEach((c) => this._set.add(c)); },
      remove(...cls) { cls.forEach((c) => this._set.delete(c)); },
      contains(c) { return this._set.has(c); },
      toggle(c, force) {
        if (force === undefined) {
          if (this._set.has(c)) this._set.delete(c);
          else this._set.add(c);
        } else if (force) this._set.add(c);
        else this._set.delete(c);
      }
    },
    hidden: false,
    textContent: "",
    title: "",
    clientWidth: 600,
    append(...nodes) {
      for (const n of nodes) {
        if (n && typeof n === "object") this.children.push(n);
      }
    },
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    },
    querySelector(sel) {
      if (sel === "img.rt-pdf-trans-img") {
        return this.children.find((c) => c.tagName === "IMG" && String(c.className).includes("rt-pdf-trans-img")) || null;
      }
      if (sel === ".rt-pdf-overlay-layer") {
        return this.children.find((c) => String(c.className).includes("rt-pdf-overlay-layer")) || null;
      }
      return null;
    },
    setAttribute(k, v) { this.attributes.set(k, String(v)); },
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === "src") delete this.src;
    },
    addEventListener() {},
    removeEventListener() {},
    scrollIntoView() {},
    getBoundingClientRect() {
      throw new Error("getBoundingClientRect should not be called by optimized getVisibleOverlayPageIndex");
    }
  };
  return el;
}

function setupEnv() {
  const counters = {
    prefsGet: 0,
    md5: 0,
    writes: 0,
    lastWrittenJson: null,
    renderCrops: 0
  };
  const timers = new Map();
  let nextTimerId = 1;
  let lastObserver = null;

  const settings = {
    provider: "openai",
    base: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    providers: {}
  };

  class MockIntersectionObserver {
    constructor(cb, opts) {
      this.cb = cb;
      this.opts = opts;
      this.observed = [];
      lastObserver = this;
    }
    observe(target) { this.observed.push(target); }
    disconnect() { this.observed = []; }
    trigger(entries) { this.cb(entries); }
  }

  const win = {
    AbortController,
    DOMException,
    IntersectionObserver: MockIntersectionObserver,
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      // Keep 1.5s save debounce pending unless enough time elapses,
      // while letting timeout guard (120s) stay harmlessly scheduled.
      const handle = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.set(id, handle);
      return id;
    },
    clearTimeout(id) {
      const handle = timers.get(id);
      if (handle) {
        clearTimeout(handle);
        timers.delete(id);
      }
    },
    confirm: () => true,
    fetch: async (_url, opts) => {
      const body = JSON.parse(opts.body);
      const userPayload = JSON.parse(body.messages[1].content);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          choices: [{ message: { content: "译文:" + userPayload.paragraph.slice(0, 12) } }]
        })
      };
    }
  };

  const doc = {
    defaultView: win,
    createElement: (tag) => createMockElement(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: t })
  };

  const context = {
    ReteroCore: core,
    rootURI: "resource://retero/",
    Cu: {
      waiveXrays: (x) => x,
      cloneInto: (x) => x
    },
    Zotero: {
      Prefs: {
        get: () => {
          counters.prefsGet++;
          return JSON.stringify(settings);
        },
        set: () => {}
      },
      getMainWindow: () => win,
      getMainWindows: () => [win],
      Utilities: {
        Internal: {
          md5: (s) => {
            counters.md5++;
            return crypto.createHash("md5").update(s).digest("hex");
          }
        }
      },
      File: {
        putContentsAsync: async (_path, content) => {
          counters.writes++;
          counters.lastWrittenJson = JSON.parse(content);
        },
        getResourceAsync: async () => ""
      },
      Reader: { _readers: [], registerEventListener() {}, unregisterEventListener() {} },
      Notifier: { registerObserver: () => "obs1", unregisterObserver() {} }
    },
    Services: {
      logins: {
        findLogins: () => [{ username: "api", password: "sk-perf-test-key" }]
      }
    },
    URL
  };

  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync("content/plugin.js", "utf8") + "\nthis.View = ReadingView; this.ReteroObj = Retero;",
    context
  );

  const reader = {
    _iframeWindow: { document: doc },
    _internalReader: {}
  };
  const view = new context.View(reader, "");
  view.cachePath = "/fake/perf-cache.json";
  view.statusEl = createMockElement("div");
  view.stopBtn = createMockElement("button");
  view.article = createMockElement("main");
  view.pdfTransPane = createMockElement("div");
  view.viewMode = "pdf-overlay";
  view.pdf = { numPages: 30 };
  view.structure = {
    catalog: {
      pages: Array.from({ length: 30 }, () => ({ viewRect: [0, 0, 612, 792] }))
    }
  };
  view.nativeReader = {
    _primaryView: {
      _pdfRenderer: {
        renderRegionCrops: async (pageIndex) => {
          counters.renderCrops++;
          return [`data:image/png;base64,PAGE_${pageIndex}`];
        }
      }
    }
  };

  const cleanupTimers = () => {
    for (const handle of timers.values()) clearTimeout(handle);
    timers.clear();
  };

  return {
    view,
    Retero: context.ReteroObj,
    reader,
    counters,
    getLastObserver: () => lastObserver,
    cleanupTimers
  };
}

function buildSynthetic30x300() {
  const paragraphs = [];
  for (let page = 0; page < 30; page++) {
    for (let k = 0; k < 10; k++) {
      const idx = page * 10 + k;
      paragraphs.push({
        id: `p-${idx}`,
        text: `Synthetic academic paragraph ${idx} on page ${page + 1} describing experimental measurements.`,
        pageIndex: page,
        pageRects: [[page, 50, 700 - k * 60, 280, 745 - k * 60]],
        translatable: true,
        isReference: false
      });
    }
  }
  return paragraphs;
}

(async () => {
  // 1. 30 pages x 300 paragraphs: page index + translationKey memoization + config cache
  {
    const { view, counters, cleanupTimers } = setupEnv();
    view.paragraphs = buildSynthetic30x300();
    view.rebuildParagraphPageIndex();
    assert.equal(view.paragraphsByPage.size, 30);

    let tkeyCalls = 0;
    const origTKey = view.translationKey.bind(view);
    view.translationKey = (p) => {
      tkeyCalls++;
      return origTKey(p);
    };

    const stage0 = createMockElement("div");
    stage0.dataset.pageIndex = "0";
    await view.renderSingleOverlayPage(stage0, 0);

    // Before T4: 300 calls per page render; After T4: 10 calls (only page 0's 10 paragraphs)
    assert.equal(tkeyCalls, 10, `expected 10 translationKey calls for single page (vs 300 before), got ${tkeyCalls}`);
    assert.equal(counters.prefsGet, 1, "config() should read Zotero.Prefs only once and cache snapshot");
    assert.equal(counters.md5, 10, "first render computes md5 once per paragraph on page");

    // Re-render page 0: md5 and prefsGet must stay 0 additional calls due to memoization
    await view.renderSingleOverlayPage(stage0, 0);
    assert.equal(tkeyCalls, 20);
    assert.equal(counters.prefsGet, 1, "cached config must not re-read Prefs on second render");
    assert.equal(counters.md5, 10, "memoized translationKey must not recompute md5");

    // Caption without id must still work cleanly
    const capKey = origTKey({ text: "Figure 1: Synthetic caption." });
    assert.equal(typeof capKey, "string");
    assert.equal(capKey.length, 32);

    // 2. Incremental refreshOverlayPages(p)
    await view.renderPDFOverlays();
    assert.equal(view.pdfTransPane.children.length, 30);
    // Mark pages 0..4 as loaded
    for (let i = 0; i < 5; i++) {
      view.pdfTransPane.children[i].dataset.imgLoaded = "1";
    }
    const refreshedPages = [];
    const origRenderSingle = view.renderSingleOverlayPage.bind(view);
    view.renderSingleOverlayPage = async (_stage, pg) => {
      refreshedPages.push(pg);
    };

    // Single-page paragraph on page 2 -> refreshes only page 2 (1 page vs 5 loaded pages)
    view.refreshOverlayPages(view.paragraphs[25]);
    assert.deepEqual(refreshedPages, [2]);

    // Cross-page paragraph spanning page 1 and 2 -> refreshes pages 1 & 2
    refreshedPages.length = 0;
    view.refreshOverlayPages({
      id: "cross",
      text: "cross page",
      pageIndex: 1,
      pageRects: [[1, 50, 50, 250, 100], [2, 50, 650, 250, 720]]
    });
    assert.deepEqual(refreshedPages.sort((a, b) => a - b), [1, 2]);
    view.renderSingleOverlayPage = origRenderSingle;

    cleanupTimers();
  }

  // 3. Batch translation of 50 paragraphs: debounced save + flushSave => 1 write instead of 50
  {
    const { view, counters, cleanupTimers } = setupEnv();
    view.paragraphs = buildSynthetic30x300().slice(0, 50);
    view.rebuildParagraphPageIndex();

    const res = await view.translateAll();
    assert.equal(res.okCount, 50);
    assert.equal(res.failCount, 0);
    assert.equal(counters.writes, 1, `expected 1 flushed write for 50-paragraph batch (vs 50 before), got ${counters.writes}`);
    assert.equal(Object.keys(counters.lastWrittenJson.translations).length, 50);

    // Also verify destroy() and Retero.shutdown() flush pending debounced save
    await view.save(); // schedules 1.5s debounce without writing immediately
    assert.equal(counters.writes, 1, "debounced save should not write synchronously");
    view.destroy();
    await view.saving;
    assert.equal(counters.writes, 2, "destroy() must flush pending debounced save");

    cleanupTimers();
  }

  // 4. Retero.shutdown() flushes pending save across open views
  {
    const { view, Retero, reader, counters, cleanupTimers } = setupEnv();
    Retero.views.set(reader, view);
    view.cache["extra-k"] = "extra-v";
    await view.save();
    assert.equal(counters.writes, 0);
    await Retero.shutdown();
    assert.equal(counters.writes, 1, "Retero.shutdown() must await flushSave()");
    assert.equal(Retero.views.size, 0);
    cleanupTimers();
  }

  // 5. renderedPages LRU <= 8, offscreen img src release, and IntersectionObserver-based getVisibleOverlayPageIndex
  {
    const { view, counters, getLastObserver, cleanupTimers } = setupEnv();
    view.paragraphs = buildSynthetic30x300();
    view.rebuildParagraphPageIndex();
    await view.renderPDFOverlays();

    // Render 15 pages sequentially -> LRU size must stay <= 8
    for (let pg = 0; pg < 15; pg++) {
      await view.renderFullPageViaPDFJS(pg);
      assert.ok(view.renderedPages.size <= 8, `LRU size exceeded 8: ${view.renderedPages.size}`);
    }
    assert.equal(view.renderedPages.size, 8);
    // Pages 7..14 are in cache; access page 7 to promote it to MRU, then render page 15 -> page 8 should be evicted, page 7 kept
    const cropsBeforeHit = counters.renderCrops;
    await view.renderFullPageViaPDFJS(7);
    assert.equal(counters.renderCrops, cropsBeforeHit, "LRU hit on page 7 should not re-render");
    await view.renderFullPageViaPDFJS(15);
    assert.equal(view.renderedPages.size, 8);
    assert.ok(view.renderedPages.has(7), "recently used page 7 must remain in LRU");
    assert.ok(!view.renderedPages.has(8), "least recently used page 8 must be evicted");

    // Simulate IntersectionObserver entering pages 3 and 4 with different ratios
    const obs = getLastObserver();
    const stage3 = view.pdfTransPane.children[3];
    const stage4 = view.pdfTransPane.children[4];
    obs.trigger([
      { target: stage3, isIntersecting: true, intersectionRatio: 0.3 },
      { target: stage4, isIntersecting: true, intersectionRatio: 0.75 }
    ]);
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(stage3.dataset.imgLoaded, "1");
    assert.equal(stage4.dataset.imgLoaded, "1");
    assert.ok(stage3.querySelector("img.rt-pdf-trans-img").src.startsWith("data:image/"));

    // getVisibleOverlayPageIndex must pick page 4 (highest intersectionRatio) without calling getBoundingClientRect
    assert.equal(view.getVisibleOverlayPageIndex(), 4);

    // Simulate stage3 leaving viewport + rootMargin -> img src released & dataset.imgLoaded cleared
    obs.trigger([{ target: stage3, isIntersecting: false, intersectionRatio: 0 }]);
    assert.equal(stage3.dataset.imgLoaded, undefined);
    assert.equal(stage3.querySelector("img.rt-pdf-trans-img").src, undefined);
    assert.equal(view.visibleOverlayPages.has(3), false);
    assert.equal(view.getVisibleOverlayPageIndex(), 4);

    cleanupTimers();
  }

  console.log(
    "PASS: T4 performance (single-page translationKey 300->10, batch 50-para writes 50->1, LRU<=8, offscreen release, IO visible page)"
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
