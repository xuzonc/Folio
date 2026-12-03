const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const core = require("../content/core.js");

const helpers = {
  now: () => 1700000000000,
  random: () => 0.1234,
  randomUUID: () => "00000000-0000-4000-8000-000000000001",
  md5: (s) => crypto.createHash("md5").update(s, "utf8").digest("hex"),
  sha256Hex: async (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex")
};

(async () => {
  // 1. credentialScope unified behavior (localhost HTTP, illegal URLs, base with path, legacy compatibility)
  assert.equal(core.credentialScope("openai", "http://localhost:11434/v1"), "openai@http://localhost:11434");
  assert.equal(core.credentialScope("openai", "http://127.0.0.1:8080/v1"), "openai@http://127.0.0.1:8080");
  assert.equal(core.credentialScope("openai", "http://example.com/v1"), "");
  assert.equal(core.credentialScope("openai", "not-a-url"), "");
  assert.equal(core.credentialScope("openai", "https://user:pass@api.openai.com/v1"), "");
  assert.equal(core.credentialScope("openai", "https://api.openai.com/v1/"), "openai@https://api.openai.com");
  assert.equal(core.credentialScope("openai", "https://proxy.example.com/openai/v1"), "openai@https://proxy.example.com");
  assert.equal(core.credentialScope("openai", ""), "openai@https://api.openai.com");
  assert.equal(core.credentialScope("deepl", ""), "deepl");
  const migrated = core.normalizeSettings({ provider: "openai", base: "https://api.openai.com/v1" });
  assert.equal(migrated.legacyCredentialOrigins.openai, "openai@https://api.openai.com");

  // 2. Provider request snapshots + success/error response parsing for all 9 providers
  const cases = [
    {
      id: "mymemory",
      settings: { provider: "mymemory" },
      secret: "",
      expectedReq: [{
        url: "https://api.mymemory.translated.net/get?q=Hello+world.&langpair=en%7Czh-CN",
        init: { redirect: "error" }
      }],
      okJson: { responseStatus: 200, responseData: { translatedText: "你好 &amp; 世界。" } },
      okText: "你好 & 世界。",
      errCases: [
        { status: 503, json: null, match: /HTTP 503/ },
        { status: 200, json: { responseStatus: 403, quotaFinished: true }, match: /额度/ },
        { status: 200, json: { responseStatus: 200, responseData: { translatedText: "   " } }, match: /未返回有效译文/ }
      ]
    },
    {
      id: "google_free",
      settings: { provider: "google_free" },
      secret: "",
      expectedReq: [{
        url: "https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=Hello+world.",
        init: { redirect: "error" }
      }],
      okJson: [[["你好", "Hello "], ["世界。", "world."]]],
      okText: "你好世界。",
      errCases: [
        { status: 429, json: null, match: /HTTP 429/ },
        { status: 200, json: [], match: /未返回有效译文/ }
      ]
    },
    {
      id: "baidu",
      settings: { provider: "baidu", appId: "baidu-app", base: "https://fanyi-api.baidu.com/api/trans/vip/translate" },
      secret: "baidu-sec",
      expectedReq: [{
        url: "https://fanyi-api.baidu.com/api/trans/vip/translate",
        init: {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "q=Hello+world.&from=en&to=zh&appid=baidu-app&salt=17000000000001234&sign=d54dd14b688f85c0402f6d0f7169f640",
          redirect: "error"
        }
      }],
      okJson: { trans_result: [{ dst: "你好世界。" }] },
      okText: "你好世界。",
      errCases: [
        { status: 500, json: null, match: /HTTP 500/ },
        { status: 200, json: { error_code: "54003", error_msg: "Invalid Access Limit" }, match: /54003/ },
        { status: 200, json: { trans_result: [] }, match: /未返回有效译文/ }
      ]
    },
    {
      id: "youdao",
      settings: { provider: "youdao", appId: "youdao-app", base: "https://openapi.youdao.com/api" },
      secret: "youdao-sec",
      expectedReq: [{
        url: "https://openapi.youdao.com/api",
        init: {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "q=Hello+world.&from=en&to=zh-CHS&appKey=youdao-app&salt=00000000-0000-4000-8000-000000000001&sign=7d25e90ec70a257e9d729aacde8116ad96437fa2c18d2959a073c2ab11858d1c&signType=v3&curtime=1700000000",
          redirect: "error"
        }
      }],
      okJson: { errorCode: "0", translation: ["你好世界。"] },
      okText: "你好世界。",
      errCases: [
        { status: 502, json: null, match: /HTTP 502/ },
        { status: 200, json: { errorCode: "108" }, match: /108/ },
        { status: 200, json: { errorCode: "0", translation: [] }, match: /未返回有效译文/ }
      ]
    },
    {
      id: "deepl",
      settings: { provider: "deepl" },
      secret: "deepl-key:fx",
      expectedReq: [{
        url: "https://api-free.deepl.com/v2/translate",
        init: {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "DeepL-Auth-Key deepl-key:fx"
          },
          body: JSON.stringify({ text: ["Hello world."], source_lang: "EN", target_lang: "ZH-HANS" }),
          redirect: "error"
        }
      }],
      okJson: { translations: [{ text: " 你好世界。 " }] },
      okText: "你好世界。",
      errCases: [
        { status: 456, json: null, match: /HTTP 456/ },
        { status: 200, json: { translations: [] }, match: /未返回有效译文/ }
      ]
    },
    {
      id: "deepseek",
      settings: { provider: "deepseek", base: "https://api.deepseek.com", model: "deepseek-chat" },
      secret: "ds-key",
      expectedReq: [{
        url: "https://api.deepseek.com/chat/completions",
        init: {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer ds-key"
          },
          body: JSON.stringify(core.translationRequest({ provider: "deepseek", base: "https://api.deepseek.com", model: "deepseek-chat" }, "Hello world.", "Prev.")),
          redirect: "error"
        }
      }],
      okJson: { choices: [{ finish_reason: "stop", message: { content: "你好世界。" } }] },
      okText: "你好世界。",
      errCases: [
        { status: 401, json: null, match: /HTTP 401/ },
        { status: 200, json: { choices: [{ finish_reason: "length", message: { content: "截断" } }] }, match: /截断/ },
        { status: 200, json: { choices: [{ message: { content: "" } }] }, match: /未返回有效译文/ }
      ]
    },
    {
      id: "openai",
      settings: { provider: "openai", base: "https://api.openai.com/v1", model: "gpt-4o-mini" },
      secret: "oai-key",
      expectedReq: [{
        url: "https://api.openai.com/v1/chat/completions",
        init: {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer oai-key"
          },
          body: JSON.stringify(core.translationRequest({ provider: "openai", base: "https://api.openai.com/v1", model: "gpt-4o-mini" }, "Hello world.", "Prev.")),
          redirect: "error"
        }
      }],
      okJson: { choices: [{ finish_reason: "stop", message: { content: "```json\n{\"translation\":\"你好世界。\"}\n```" } }] },
      okText: "你好世界。",
      errCases: [
        { status: 429, json: null, match: /HTTP 429/ },
        { status: 200, json: { choices: [{ finish_reason: "length", message: { content: "截断" } }] }, match: /截断/ }
      ]
    },
    {
      id: "gemini",
      settings: { provider: "gemini", base: "https://generativelanguage.googleapis.com", model: "gemini-2.5-flash" },
      secret: "gem-key",
      expectedReq: [{
        url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
        init: {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": "gem-key"
          },
          body: JSON.stringify(core.geminiRequest("Hello world.", "Prev.")),
          redirect: "error"
        }
      }],
      okJson: { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "你好世界。" }] } }] },
      okText: "你好世界。",
      errCases: [
        { status: 403, json: null, match: /HTTP 403/ },
        { status: 200, json: { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: "截断" }] } }] }, match: /截断/ },
        { status: 200, json: { candidates: [] }, match: /未返回有效译文/ }
      ]
    },
    {
      id: "claude",
      settings: { provider: "claude", base: "https://api.anthropic.com", model: "claude-3-5-sonnet-latest" },
      secret: "cld-key",
      expectedReq: [{
        url: "https://api.anthropic.com/v1/messages",
        init: {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": "cld-key",
            "anthropic-version": "2023-06-01"
          },
          body: JSON.stringify(core.claudeRequest({ provider: "claude", base: "https://api.anthropic.com", model: "claude-3-5-sonnet-latest" }, "Hello world.", "Prev.")),
          redirect: "error"
        }
      }],
      okJson: { stop_reason: "end_turn", content: [{ type: "text", text: "你好世界。" }] },
      okText: "你好世界。",
      errCases: [
        { status: 401, json: null, match: /HTTP 401/ },
        { status: 200, json: { stop_reason: "max_tokens", content: [{ type: "text", text: "截断" }] }, match: /截断/ },
        { status: 200, json: { content: [] }, match: /未返回有效译文/ }
      ]
    }
  ];

  for (const c of cases) {
    const reqs = await core.buildProviderRequests(c.id, c.settings, "Hello world.", "Prev.", c.secret, helpers);
    assert.deepStrictEqual(reqs, c.expectedReq, `${c.id} request snapshot mismatch`);
    const parsed = core.parseProviderResponse(c.id, 200, c.okJson);
    assert.equal(parsed.text, c.okText, `${c.id} success parse mismatch`);
    for (const errCase of c.errCases) {
      assert.throws(() => core.parseProviderResponse(c.id, errCase.status, errCase.json), errCase.match, `${c.id} error case mismatch`);
    }
  }

  // Local OpenAI without secret omits Authorization header
  const localReqs = await core.buildProviderRequests(
    "openai",
    { provider: "openai", base: "http://localhost:11434/v1", model: "qwen2.5" },
    "Hello world.",
    "",
    "",
    helpers
  );
  assert.equal(localReqs[0].init.headers.Authorization, undefined);

  console.log("PASS: 9 provider request snapshots, success/error response adapters, and unified credentialScope");
})();
