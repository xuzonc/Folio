const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const core = require("../content/core.js");

function createRealm(fetchImpl) {
  const delays = [];
  let timerId = 1;
  const timers = new Map();
  const realm = {
    AbortController,
    DOMException,
    delays,
    setTimeout(fn, ms) {
      const id = timerId++;
      if (ms >= 60000) {
        const t = setTimeout(() => {
          timers.delete(id);
          fn();
        }, ms);
        timers.set(id, t);
        return id;
      }
      delays.push(ms);
      const t = setTimeout(() => {
        timers.delete(id);
        fn();
      }, 0);
      timers.set(id, t);
      return id;
    },
    clearTimeout(id) {
      const t = timers.get(id);
      if (t) {
        clearTimeout(t);
        timers.delete(id);
      }
    },
    fetch: fetchImpl
  };
  return realm;
}

function loadPlugin(realm, loginsOverride = {}) {
  const settings = {
    provider: "openai",
    base: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    providers: {}
  };
  const context = {
    ReteroCore: core,
    rootURI: "resource://retero/",
    Zotero: {
      Prefs: { get: () => JSON.stringify(settings), set() {} },
      getMainWindow: () => realm,
      getMainWindows: () => [realm],
      Utilities: { Internal: { md5: (s) => crypto.createHash("md5").update(s).digest("hex") } },
      File: { putContentsAsync: async () => {}, getResourceAsync: async () => "" },
      Reader: { _readers: [], registerEventListener() {}, unregisterEventListener() {} },
      Notifier: { registerObserver: () => "obs1", unregisterObserver() {} }
    },
    Services: {
      logins: {
        findLogins: () => [{ username: "api", password: "sk-secret-key-value-123456" }],
        ...loginsOverride
      }
    },
    ChromeUtils: {
      importESModule: () => ({
        nsLoginInfo: class {
          init(origin, formOrigin, realmName, user, pass) {
            this.origin = origin;
            this.httpRealm = realmName;
            this.username = user;
            this.password = pass;
          }
        }
      })
    },
    URL
  };
  vm.createContext(context);
  vm.runInContext(
    fs.readFileSync("content/plugin.js", "utf8") + "\nthis.View = ReadingView; this.ReteroObj = Retero;",
    context
  );
  return { context, settings };
}

function makeView(View) {
  const doc = { defaultView: { clearTimeout() {}, confirm: () => true } };
  const view = new View({ _iframeWindow: { document: doc } }, "");
  view.cachePath = "/fake/cache.json";
  view.statusEl = { textContent: "", hidden: false, classList: { toggle() {} } };
  view.stopBtn = { hidden: true };
  return view;
}

function attachParagraphs(view, count) {
  view.paragraphs = [];
  for (let i = 1; i <= count; i++) {
    const p = { id: "p" + i, text: `Paragraph ${i} text.`, pageIndex: 0 };
    view.paragraphs.push(p);
    view.nodes.set(p.id, {
      zh: { textContent: "", hidden: true, classList: { add() {}, remove() {} } },
      node: { classList: { add() {} } },
      transBtn: { textContent: "译" }
    });
  }
}

(async () => {
  // 1. Retry exponential backoff (500/502/503/504/429) max 3 retries + Retry-After cap at 10s
  {
    let calls = 0;
    const realm = createRealm(async () => {
      calls++;
      if (calls <= 3) return { ok: false, status: [500, 502, 504][calls - 1], headers: { get: () => null } };
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "ok" } }] }) };
    });
    const { context } = loadPlugin(realm);
    const view = makeView(context.View);
    const res = await view.performTranslation("hello", "", new AbortController(), realm);
    assert.equal(res, "ok");
    assert.equal(calls, 4);
    assert.deepEqual(realm.delays, [900, 1800, 3600]);
  }

  {
    let calls = 0;
    const realm = createRealm(async () => {
      calls++;
      if (calls === 1) return { ok: false, status: 429, headers: { get: (k) => (k === "Retry-After" ? "30" : null) } };
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "ok2" } }] }) };
    });
    const { context } = loadPlugin(realm);
    const view = makeView(context.View);
    const res = await view.performTranslation("hello", "", new AbortController(), realm);
    assert.equal(res, "ok2");
    assert.deepEqual(realm.delays, [10000], "Retry-After > 10s must be capped at 10000ms");
  }

  // 2. AbortSignal stops retries immediately
  {
    let calls = 0;
    const controller = new AbortController();
    const realm = createRealm(async () => {
      calls++;
      controller.abort();
      return { ok: false, status: 503, headers: { get: () => null } };
    });
    const { context } = loadPlugin(realm);
    const view = makeView(context.View);
    const resp = await view.fetchWithRetry(realm, "https://api.openai.com/v1/chat/completions", {}, controller);
    assert.equal(resp.status, 503);
    assert.equal(calls, 1, "Aborted signal must not retry");
  }

  // 3. Error sanitization + 200 char limit
  {
    const longErr = "Invalid auth with sk-secret-key-value-123456 and Bearer tok_abcdef123456 and ?key=MY_SECRET " + "x".repeat(260);
    const realm = createRealm(async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { message: longErr } })
    }));
    const { context } = loadPlugin(realm);
    const view = makeView(context.View);
    await assert.rejects(
      () => view.performTranslation("hello", "", new AbortController(), realm),
      (err) => {
        assert.equal(err.status, 400);
        assert.ok(!err.message.includes("sk-secret-key-value-123456"), "secret must be redacted");
        assert.ok(!err.message.includes("tok_abcdef123456"), "Bearer token must be redacted");
        assert.ok(!err.message.includes("MY_SECRET"), "query key must be redacted");
        assert.ok(err.message.length < 280, "error snippet must be truncated");
        return true;
      }
    );
  }

  // 4. Batch fault tolerance: single error continues & reports summary
  {
    let n = 0;
    const realm = createRealm(async () => {
      n++;
      if (n === 1) return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "译1" } }] }) };
      if (n === 2) return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: "bad input" } }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: "译3" } }] }) };
    });
    const { context } = loadPlugin(realm);
    const view = makeView(context.View);
    attachParagraphs(view, 3);
    const res = await view.translateAll();
    assert.equal(res.okCount, 2);
    assert.equal(res.failCount, 1);
    assert.ok(view.statusEl.textContent.includes("成功 2 / 失败 1，可再次点击重试失败段"));
  }

  // 5. Batch fault tolerance: stops after 3 consecutive failures
  {
    const realm = createRealm(async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { message: "transient" } })
    }));
    const { context } = loadPlugin(realm);
    const view = makeView(context.View);
    attachParagraphs(view, 5);
    const res = await view.translateAll();
    assert.equal(res.okCount, 0);
    assert.equal(res.failCount, 3);
    assert.ok(view.statusEl.textContent.includes("连续失败 3 段"));
  }

  // 6. Batch fault tolerance: immediate stop on 401/403 and quota exhaustion
  {
    for (const errCase of [
      { status: 401, body: { error: { message: "Unauthorized" } } },
      { status: 429, body: { error: { message: "insufficient_quota" } } }
    ]) {
      let calls = 0;
      const realm = createRealm(async () => {
        calls++;
        return { ok: false, status: errCase.status, text: async () => JSON.stringify(errCase.body) };
      });
      const { context } = loadPlugin(realm);
      const view = makeView(context.View);
      attachParagraphs(view, 4);
      const res = await view.translateAll();
      assert.equal(res.failCount, 1, `status ${errCase.status} should stop batch immediately`);
      assert.equal(calls, errCase.status === 429 ? 4 : 1);
    }
  }

  // 7. mergeProviderDrafts preserves edits across switched providers
  {
    const merged = core.mergeProviderDrafts(
      { deepseek: { base: "https://api.deepseek.com", model: "deepseek-chat", appId: "" } },
      {
        deepseek: { base: "https://api.deepseek.com", model: "deepseek-reasoner", appId: "" },
        baidu: { base: "", model: "", appId: "my-app-id" }
      },
      "openai",
      { base: "http://localhost:11434/v1", model: "qwen2.5", appId: "" }
    );
    assert.equal(merged.deepseek.model, "deepseek-reasoner");
    assert.equal(merged.baidu.appId, "my-app-id");
    assert.equal(merged.openai.base, "http://localhost:11434/v1");
  }

  // 8. LoginManager async searchLoginsAsync & addLoginAsync with sync fallback
  {
    let asyncSearched = false;
    let asyncAdded = false;
    const realm = createRealm(async () => ({ ok: true }));
    const { context } = loadPlugin(realm, {
      searchLoginsAsync: async ({ httpRealm }) => {
        asyncSearched = true;
        return httpRealm.startsWith("openai@") ? [{ username: "api", password: "async-password" }] : [];
      },
      addLoginAsync: async () => {
        asyncAdded = true;
      }
    });
    const view = makeView(context.View);
    const sec = await view.getSecret("openai", "https://api.openai.com/v1");
    assert.equal(sec, "async-password");
    assert.equal(asyncSearched, true);
    await view.setSecret("deepseek", "https://api.deepseek.com", "new-ds-key");
    assert.equal(asyncAdded, true);
  }

  // 9. Multiple activeRequests abort & Retero.closeView / onMainWindowUnload cleanup
  {
    const realm = createRealm(async () => ({ ok: true }));
    const { context } = loadPlugin(realm);
    const view = makeView(context.View);
    const c1 = new AbortController();
    const c2 = new AbortController();
    view.activeRequests.add(c1);
    view.activeRequests.add(c2);
    view.abortAllRequests();
    assert.equal(c1.signal.aborted, true);
    assert.equal(c2.signal.aborted, true);
    assert.equal(view.activeRequests.size, 0);

    const reader = { _window: realm, itemID: 99 };
    const v2 = makeView(context.View);
    v2.reader = reader;
    context.ReteroObj.views.set(reader, v2);
    context.ReteroObj.onMainWindowUnload(realm);
    assert.equal(context.ReteroObj.views.size, 0);
    assert.equal(v2.cancelled, true);
  }

  console.log("PASS: retry backoff, Retry-After cap, error redaction, batch fault tolerance, drafts merge, async LoginManager, and view cleanup");
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
