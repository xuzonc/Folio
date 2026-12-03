/* global Zotero, Services, ChromeUtils, Cu, ReteroCore, URL, URLSearchParams, crypto, rootURI */
var Retero = {
  views: new Map(),
  buttons: new Set(),
  menus: new Set(),

  async startup() {
    this.css = await Zotero.File.getResourceAsync(rootURI + "content/reader.css");
    for (const win of Zotero.getMainWindows()) this.addMenu(win);
    this.handler = (event) => this.addButton(event);
    Zotero.Reader.registerEventListener("renderToolbar", this.handler, "retero@local.reader");
    if (Zotero.Notifier?.registerObserver) {
      this.notifierID = Zotero.Notifier.registerObserver(
        {
          notify: (event, type, ids) => {
            if (event !== "close" || type !== "file") return;
            for (const [reader, view] of Array.from(this.views.entries())) {
              if (reader?._isTabClosed || (Array.isArray(ids) && ids.includes(reader?.itemID))) {
                this.closeView(reader);
              }
            }
          }
        },
        ["file"]
      );
    }
    for (const reader of Zotero.Reader._readers) {
      const doc = reader._iframeWindow?.document;
      const target = doc?.querySelector(".toolbar .end") || doc?.querySelector(".toolbar");
      if (target) this.addButton({ reader, doc, append: (node) => target.append(node) });
    }
  },

  shutdown() {
    Zotero.Reader.unregisterEventListener("renderToolbar", this.handler);
    if (this.notifierID && Zotero.Notifier?.unregisterObserver) {
      Zotero.Notifier.unregisterObserver(this.notifierID);
      this.notifierID = null;
    }
    const pendingSaves = [];
    for (const [reader, view] of Array.from(this.views.entries())) {
      this.closeView(reader);
      if (view?.saving) pendingSaves.push(view.saving);
    }
    for (const button of this.buttons) {
      try {
        if (typeof Cu === "undefined" || !Cu.isDeadWrapper?.(button)) button.remove();
      } catch (_) {}
    }
    for (const menu of this.menus) {
      try {
        if (typeof Cu === "undefined" || !Cu.isDeadWrapper?.(menu)) menu.remove();
      } catch (_) {}
    }
    this.views.clear();
    this.buttons.clear();
    this.menus.clear();
    return Promise.allSettled(pendingSaves);
  },

  closeView(reader) {
    const view = this.views.get(reader);
    if (!view) return;
    this.views.delete(reader);
    view.destroy();
  },

  onMainWindowUnload(win) {
    for (const [reader, view] of Array.from(this.views.entries())) {
      if (!win || reader?._window === win || view.win?.top === win || view.doc?.defaultView?.top === win) {
        this.closeView(reader);
      }
    }
  },

  addMenu(win) {
    const doc = win.document;
    if (doc.getElementById("retero-tools-menu")) return;
    const popup = doc.getElementById("menu_ToolsPopup");
    if (!popup) return;
    const menu = doc.createXULElement("menuitem");
    menu.id = "retero-tools-menu";
    menu.setAttribute("label", "Folio · 双语阅读");
    menu.addEventListener("command", async () => {
      try {
        const reader = Zotero.Reader.getByTabID(win.Zotero_Tabs.selectedID);
        if (!reader || reader.type !== "pdf") {
          win.alert("请先打开并选中一个 PDF 阅读标签页。");
          return;
        }
        await this.open(reader);
      } catch (e) {
        Zotero.logError(e);
        win.alert("Folio：" + e.message);
      }
    });
    popup.append(menu);
    this.menus.add(menu);
  },

  addButton({ reader, doc, append }) {
    if (reader.type !== "pdf" || doc.querySelector("[data-retero-button]")) return;
    const button = doc.createElement("button");
    button.textContent = "双语阅读";
    button.title = "Folio";
    button.setAttribute("data-retero-button", "true");
    button.style.cssText = "padding:3px 9px;cursor:pointer;white-space:nowrap";
    button.addEventListener("click", () =>
      this.open(reader).catch((e) => {
        Zotero.logError(e);
        reader._iframeWindow.alert(e.message);
      })
    );
    append(button);
    this.buttons.add(button);
  },

  async open(reader) {
    if (this.views.has(reader)) {
      const v = this.views.get(reader);
      v.setVisible(v.root.hidden);
      return;
    }
    const view = new ReadingView(reader, this.css);
    this.views.set(reader, view);
    view._onUnload = () => this.closeView(reader);
    reader._iframeWindow?.addEventListener?.("unload", view._onUnload, { once: true });
    try {
      await view.init();
    } catch (e) {
      this.closeView(reader);
      throw new Error((view.stage || "init") + ": " + e.message);
    }
  }
};

class ReadingView {
  constructor(reader, css) {
    this.reader = reader;
    this.doc = reader._iframeWindow.document;
    this.win = this.doc.defaultView;
    this.css = css;
    this.cancelled = false;
    this.paragraphs = [];
    this.paragraphsByPage = new Map();
    this._hasPageIndex = false;
    this.figures = [];
    this.figureMap = new Map();
    this.renderedPages = new Map();
    this.visibleOverlayPages = new Map();
    this.nodes = new Map();
    this.cache = {};
    this.cropStore = {};
    this._cfg = null;
    this._cfgSig = "";
    this._tkeyCache = new Map();
    this._saveTimer = null;
    this._saveDirty = false;
    this.busy = false;
    this.batch = false;
    this.activeRequests = new Set();
    this.viewMode = "split";
    this.rightMode = "pdf";
    this.activeFigure = null;
  }

  abortAllRequests() {
    for (const controller of this.activeRequests) {
      try {
        controller.abort();
      } catch (_) {}
    }
    this.activeRequests.clear();
  }

  el(tag, text, parent, cls) {
    const e = this.doc.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    if (parent) parent.append(e);
    return e;
  }

  button(text, parent, fn, cls) {
    const b = this.el("button", text, parent, cls);
    b.type = "button";
    b.addEventListener("click", (ev) =>
      Promise.resolve(fn(ev)).catch((e) => this.setStatus(e.message, "error"))
    );
    return b;
  }

  setStatus(text, tone = "idle") {
    if (!this.statusEl) return;
    this.statusEl.textContent = text || "";
    this.statusEl.hidden = !text;
    this.statusEl.classList.toggle("is-busy", tone === "busy");
    this.statusEl.classList.toggle("is-error", tone === "error");
  }

  async init() {
    this.invalidateConfigCache();
    this.style = this.el("style", this.css, this.doc.head);
    this.root = this.el("section", "", this.doc.body, "retero");
    this.root.setAttribute("aria-label", "Folio · 双语阅读");
    this.root.style.top = "0px";

    this.appearance = this.readAppearance();
    this.buildToolbar();

    this.grid = this.el("div", "", this.root, "rt-grid");
    this.article = this.el("main", "", this.grid, "rt-article");
    this.stream = this.el("div", "", this.article, "rt-stream");
    this.pdfTransPane = this.el("div", "", this.article, "rt-pdf-trans-pane");
    this.pdfTransPane.hidden = true;

    this.divider = this.el("div", "", this.grid, "rt-divider");
    this.divider.tabIndex = 0;
    this.divider.setAttribute("role", "separator");
    this.divider.setAttribute("aria-label", "调整左右分栏比例");
    this.divider.setAttribute("aria-orientation", "vertical");
    this.divider.setAttribute("aria-valuemin", "25");
    this.divider.setAttribute("aria-valuemax", "75");

    this.aside = this.el("aside", "", this.grid, "rt-aside");
    this.buildAside();

    this.setFontSize(this.appearance.fontSize, false);
    this.setDisplayMode(this.appearance.displayMode || "bilingual", false);
    this.setSplitRatio(this.appearance.splitRatio, false);
    this.bindDivider();

    this.layoutObserver = new this.win.ResizeObserver(() => {
      this.updatePDFLayout();
    });
    this.layoutObserver.observe(this.pdfFrame);
    this.layoutObserver.observe(this.root);

    const internal = this.reader._internalReader?._primaryView;
    if (!internal) throw new Error("阅读器尚未就绪，请返回 PDF 后重新打开。");
    await internal.initializedPromise;
    this.pdfWindow = Cu.waiveXrays(internal._iframeWindow);
    this.pdf = this.pdfWindow?.PDFViewerApplication?.pdfDocument;
    if (!this.pdf) throw new Error("无法连接 PDF 解析器。");

    this.item = Zotero.Items.get(this.reader.itemID);
    this.dir = Zotero.DataDirectory.dir + "/retero";
    await Zotero.File.createDirectoryIfMissingAsync(this.dir);
    const fingerprint = this.pdf.fingerprints?.[0] || this.pdf.fingerprint || this.item.key;
    this.cachePath = `${this.dir}/${this.item.libraryID}-${this.item.key}-${fingerprint}.json`;
    try {
      const saved = JSON.parse(await Zotero.File.getContentsAsync(this.cachePath));
      this.cache = saved.translations || {};
      this.cropStore = saved.figures || {};
    } catch (_) {}

    this.stage = "create observer";
    this.observer = new this.win.IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible.length) {
          const hit = this.paragraphs.find((p) => p.id === visible[0].target.dataset.pid);
          if (hit) this.activate(hit, false, true);
        }
      },
      { root: this.article, rootMargin: "-8% 0px -58% 0px", threshold: [0, 0.25, 0.5] }
    );

    await this.loadFromNativeSDT();
    this.setRightMode("pdf");
    this.setVisible(true);
    this.ready = true;

    const firstBody = this.paragraphs.find((p) => !p.isReference && !p.isDocTitle) || this.paragraphs[0];
    if (firstBody) this.activate(firstBody, false);
    if (this.figures.length) {
      this.showFigure(this.figures[0].key, false);
    }
  }

  populateGroupedProviderSelect(selectEl, useShortName = false) {
    selectEl.replaceChildren();
    const groups = new Map();
    for (const p of ReteroCore.PROVIDERS) {
      const gName = p.group || "其他";
      if (!groups.has(gName)) {
        const og = this.el("optgroup", "", selectEl);
        og.label = gName;
        groups.set(gName, og);
      }
      const opt = this.el("option", useShortName ? p.shortName : p.label, groups.get(gName));
      opt.value = p.id;
    }
  }

  buildToolbar() {
    const bar = this.el("header", "", this.root, "rt-bar");
    this.bar = bar;
    this.el("span", "Folio", bar, "rt-brand");

    const viewSeg = this.el("div", "", bar, "rt-seg");
    viewSeg.setAttribute("role", "group");
    viewSeg.setAttribute("aria-label", "阅读视图切换");
    this.viewModeButtons = {};
    for (const [id, label] of [["split", "双栏"], ["pdf-overlay", "PDF 译文"]]) {
      const b = this.button(label, viewSeg, () => this.setViewMode(id));
      b.dataset.viewMode = id;
      if (id === "split") b.classList.add("is-active");
      this.viewModeButtons[id] = b;
    }

    const modeSeg = this.el("div", "", bar, "rt-seg");
    modeSeg.setAttribute("role", "group");
    modeSeg.setAttribute("aria-label", "阅读显示模式");
    this.modeSeg = modeSeg;
    this.modeButtons = {};
    for (const [id, label] of [["bilingual", "双语"], ["zh", "仅译"], ["en", "仅英"]]) {
      const b = this.button(label, modeSeg, () => this.setDisplayMode(id));
      b.dataset.mode = id;
      this.modeButtons[id] = b;
    }

    this.fontSelect = this.el("select", "", bar, "rt-compact-select");
    this.fontSelect.setAttribute("aria-label", "左栏字号");
    this.fontSelect.title = "左栏字号";
    for (let size = 12; size <= 28; size++) {
      const option = this.el("option", size + "px", this.fontSelect);
      option.value = String(size);
    }
    this.fontSelect.addEventListener("change", () => this.setFontSize(Number(this.fontSelect.value)));

    this.el("span", "", bar, "rt-bar-sep");

    this.engineSelect = this.el("select", "", bar, "rt-engine-select");
    this.engineSelect.setAttribute("aria-label", "快捷切换翻译引擎");
    this.engineSelect.title = "快捷切换翻译引擎";
    this.populateGroupedProviderSelect(this.engineSelect, true);
    this.engineSelect.value = this.config().provider;
    this.engineSelect.addEventListener("change", () => this.quickSwitchProvider(this.engineSelect.value));

    this.transPrimaryBtn = this.button("译本段", bar, () => {
      if (this.viewMode === "pdf-overlay") return this.translateCurrentPDFPage();
      return this.translate(this.active);
    }, "rt-btn-primary");
    this.button("译全文", bar, () => this.translateAll(), "rt-btn-subtle");
    this.stopBtn = this.button("停止", bar, () => {
      this.stop = true;
      this.abortAllRequests();
      this.setStatus("已停止翻译");
    }, "rt-btn-subtle");
    this.stopBtn.hidden = true;

    this.statusEl = this.el("span", "正在解析文献…", bar, "rt-status is-busy");
    this.el("span", "", bar, "rt-bar-spacer");

    this.button("设置", bar, () => this.settings(), "rt-btn-ghost");
    this.button("说明", bar, () => this.help(), "rt-btn-ghost");
    this.button("返回 PDF", bar, () => this.setVisible(false), "rt-btn-ghost");
  }

  async searchLoginsByRealm(httpRealm) {
    if (typeof Services?.logins?.searchLoginsAsync === "function") {
      try {
        const res = await Services.logins.searchLoginsAsync({
          origin: "chrome://retero",
          httpRealm
        });
        if (Array.isArray(res)) return res;
      } catch (_) {}
    }
    if (typeof Services?.logins?.findLogins === "function") {
      return Services.logins.findLogins("chrome://retero", null, httpRealm) || [];
    }
    return [];
  }

  async getSecret(providerId, baseUrl, settingsObj = null) {
    const meta = ReteroCore.getProviderMeta(providerId);
    if (meta.auth === "none") return "";
    const resolvedBase = (baseUrl || meta.defaultBase || "").trim();
    if (meta.id === "openai" && ReteroCore.isLocalEndpoint(resolvedBase)) return "";

    const scope = ReteroCore.credentialScope(meta.id, resolvedBase);
    if (!scope) return "";
    try {
      const scoped = (await this.searchLoginsByRealm(scope)).find((x) => x.username === "api");
      if (scoped?.password) return scoped.password;

      const legacyOrigins = settingsObj?.legacyCredentialOrigins || {};
      const legacyBound = legacyOrigins[meta.id];
      if (legacyBound && legacyBound !== scope) {
        return "";
      }
      const legacy = (await this.searchLoginsByRealm(meta.id)).find((x) => x.username === "api");
      return legacy?.password || "";
    } catch (_) {
      return "";
    }
  }

  async setSecret(providerId, baseUrl, secretValue) {
    const meta = ReteroCore.getProviderMeta(providerId);
    const scope = ReteroCore.credentialScope(meta.id, (baseUrl || meta.defaultBase || "").trim());
    if (!scope) throw new Error("接口地址无效，无法保存密钥。");
    const { nsLoginInfo } = ChromeUtils.importESModule("resource://gre/modules/LoginInfo.sys.mjs");
    const current = (await this.searchLoginsByRealm(scope)).find((x) => x.username === "api");
    const login = new nsLoginInfo();
    login.init("chrome://retero", null, scope, "api", secretValue, "", "");
    if (current) {
      Services.logins.modifyLogin(current, login);
    } else if (typeof Services.logins.addLoginAsync === "function") {
      await Services.logins.addLoginAsync(login);
    } else {
      Services.logins.addLogin(login);
    }
  }

  findSavedSecret(providerId, baseUrl, settingsObj = null) {
    const meta = ReteroCore.getProviderMeta(providerId);
    if (meta.auth === "none") return "";
    const resolvedBase = (baseUrl || meta.defaultBase || "").trim();
    if (meta.id === "openai" && ReteroCore.isLocalEndpoint(resolvedBase)) return "";

    const scope = ReteroCore.credentialScope(meta.id, resolvedBase);
    if (!scope) return "";
    try {
      const scoped = Services.logins.findLogins("chrome://retero", null, scope).find((x) => x.username === "api");
      if (scoped?.password) return scoped.password;

      const legacyOrigins = settingsObj?.legacyCredentialOrigins || {};
      const legacyBound = legacyOrigins[meta.id];
      if (legacyBound && legacyBound !== scope) {
        return "";
      }
      const legacy = Services.logins.findLogins("chrome://retero", null, meta.id).find((x) => x.username === "api");
      return legacy?.password || "";
    } catch (_) {
      return "";
    }
  }

  hasSavedSecret(providerId, baseUrl = "", settingsObj = null) {
    return !!this.findSavedSecret(providerId, baseUrl, settingsObj || this.config());
  }

  quickSwitchProvider(nextId) {
    const nextCfg = ReteroCore.switchProviderSettings(this.config(), nextId);
    const meta = ReteroCore.getProviderMeta(nextCfg.provider);
    const keyReady =
      meta.auth === "none" ||
      (meta.id === "openai" && ReteroCore.isLocalEndpoint(nextCfg.base)) ||
      this.hasSavedSecret(meta.id, nextCfg.base, nextCfg);
    const appIdReady = meta.auth !== "appid_secret" || !!nextCfg.appId;

    if (!keyReady || !appIdReady) {
      // Revert selector until user saves credentials in dialog
      this.engineSelect.value = this.config().provider;
      this.settings(meta.id);
      return;
    }

    Zotero.Prefs.set("retero.settings", JSON.stringify(nextCfg), true);
    this.invalidateConfigCache();
    this.engineSelect.value = meta.id;
    this.refreshTranslationsView();
    this.setStatus(`引擎：${meta.shortName}`);
  }

  refreshTranslationsView() {
    for (const p of this.paragraphs) {
      const entry = this.nodes.get(p.id);
      if (!entry) continue;
      const cached = this.cache[this.translationKey(p)];
      if (cached) {
        entry.zh.textContent = cached;
        entry.zh.hidden = false;
        entry.zh.classList.remove("rt-zh-loading", "rt-zh-error");
        entry.node.classList.add("has-zh");
        if (entry.transBtn) entry.transBtn.textContent = "重译";
      } else if (entry.transBtn) {
        entry.transBtn.textContent = "译";
      }
    }
    if (this.viewMode === "pdf-overlay") this.renderPDFOverlays();
  }

  buildAside() {
    const bar = this.el("div", "", this.aside, "rt-aside-toolbar");

    // Figure quick-jump controls right inside the native PDF toolbar
    this.figureControls = this.el("div", "", bar, "rt-aside-controls");
    this.figureControls.style.marginLeft = "0";
    this.button("‹", this.figureControls, () => this.stepFigure(-1), "rt-btn-ghost").setAttribute("aria-label", "上一张图表");
    this.figureSelect = this.el("select", "", this.figureControls, "rt-compact-select");
    this.figureSelect.setAttribute("aria-label", "跳转图表所在页");
    this.figureSelect.addEventListener("change", () => {
      if (this.figureSelect.value) this.showFigure(this.figureSelect.value, true);
    });
    this.button("›", this.figureControls, () => this.stepFigure(1), "rt-btn-ghost").setAttribute("aria-label", "下一张图表");
    this.toggleCapPageBtn = this.button("看图注", this.figureControls, () => this.toggleFigureOrCaptionPage(), "rt-btn-ghost");
    this.toggleCapPageBtn.hidden = true;
    this.captionBtn = this.button("译图注", this.figureControls, () => this.toggleCaptionPopover(), "rt-btn-ghost");
    this.captionBtn.disabled = true;
    this.captionBtn.title = "当前图表暂无可识别图注";

    // Native PDF zoom & paragraph-locate controls
    this.pdfControls = this.el("div", "", bar, "rt-aside-controls");
    this.button("−", this.pdfControls, () => this.zoomPDF(1 / 1.15), "rt-btn-ghost").setAttribute("aria-label", "缩小 PDF");
    this.pdfPercent = this.el("input", "", this.pdfControls, "rt-percent-input");
    this.pdfPercent.type = "number";
    this.pdfPercent.min = "25";
    this.pdfPercent.max = "400";
    this.pdfPercent.step = "10";
    this.pdfPercent.value = "100";
    this.pdfPercent.setAttribute("aria-label", "PDF 缩放百分比");
    this.pdfPercent.addEventListener("change", () => this.setPDFScale(Number(this.pdfPercent.value) / 100));
    this.el("span", "%", this.pdfControls, "rt-muted-unit");
    this.button("+", this.pdfControls, () => this.zoomPDF(1.15), "rt-btn-ghost").setAttribute("aria-label", "放大 PDF");
    this.button("适宽", this.pdfControls, () => this.fitPDFWidth(), "rt-btn-ghost");
    this.button("定位本段", this.pdfControls, () => {
      if (this.active) this.reader.navigate({ pageIndex: this.active.pageIndex });
    }, "rt-btn-ghost");

    // Lightweight caption popover inside right pane
    this.captionPopover = this.el("div", "", this.aside, "rt-caption-popover");
    this.captionPopover.hidden = true;
    const popHead = this.el("div", "", this.captionPopover, "rt-caption-pop-head");
    this.captionTitleEl = this.el("strong", "图注", popHead, "rt-caption-pop-title");
    const popActions = this.el("div", "", popHead, "rt-caption-pop-actions");
    this.captionTransBtn = this.button("译", popActions, () => {
      if (this.activeFigure?.caption) return this.translateCaption(this.activeFigure, this.captionZhEl, true);
    }, "rt-btn-subtle");
    this.button("×", popActions, () => {
      this.captionPopover.hidden = true;
    }, "rt-btn-ghost").setAttribute("aria-label", "关闭图注弹层");
    this.captionEnEl = this.el("p", "", this.captionPopover, "rt-caption-en");
    this.captionZhEl = this.el("p", "", this.captionPopover, "rt-caption-zh");

    // Original PDF transparent hole (always active, natively scrollable & zoomable)
    this.pdfFrame = this.el("div", "", this.aside, "rt-pdf-frame");
    this.pdfFrame.setAttribute("aria-label", "原始 PDF 阅读区域");
    this.figureStage = this.pdfFrame;
  }

  async computePageGraphicScore(pageIndex) {
    if (!this.pdf || pageIndex < 0 || pageIndex >= this.pdf.numPages) return 0;
    this._pageGraphicScores ??= new Map();
    if (this._pageGraphicScores.has(pageIndex)) return this._pageGraphicScores.get(pageIndex);
    try {
      const page = await this.pdf.getPage(pageIndex + 1);
      const opList = await page.getOperatorList();
      const fns = Cu.waiveXrays(opList?.fnArray) || [];
      // PDF.js OPS: 66=paintXObject, 83..90=paintImage*, 74=paintFormXObjectBegin, 62=shadingFill, 91=constructPath, 19=rectangle
      let imageOps = 0, vectorOps = 0;
      for (let i = 0; i < fns.length; i++) {
        const op = fns[i];
        if (op === 66 || (op >= 83 && op <= 90)) imageOps++;
        else if (op === 91 || op === 74 || op === 62 || op === 19) vectorOps++;
      }
      const score = imageOps * 60 + vectorOps;
      this._pageGraphicScores.set(pageIndex, score);
      return score;
    } catch (_) {
      return 0;
    }
  }

  async refineCrossPageFigureLocations(structure) {
    if (!this.pdf || !this.figures?.length) return;
    const totalPages = this.pdf.numPages || 0;
    const content = structure?.content || [];
    const proseCharsOnPage = (pg) => {
      let chars = 0;
      for (const b of content) {
        if (!b || b.flowClass === "excluded" || b.flowClass === "auxiliary" || b.type !== "paragraph") continue;
        const p0 = b.anchor?.pageRects?.[0]?.[0];
        if (p0 !== pg) continue;
        const txt = (b.content || []).map((c) => c?.text || "").join("").trim();
        if (!ReteroCore.captionMeta(txt, true)) chars += txt.length;
      }
      return chars;
    };

    const claimedPages = new Set(
      this.figures.filter((f) => f.nativeRefs?.length > 0).map((f) => f.pageIndex)
    );

    for (const fig of this.figures) {
      if (fig.nativeRefs?.length > 0) continue;
      const capPg = fig.captionPageIndex ?? fig.pageIndex;
      const selfScore = await this.computePageGraphicScore(fig.pageIndex);
      // Only relocate if current page has very low graphic paint activity (e.g. a facing caption-only or text+caption page)
      if (selfScore >= 90) continue;

      let bestPage = -1;
      let bestScore = Math.max(45, selfScore * 2.5);
      for (const candPg of [capPg - 1, capPg + 1]) {
        if (candPg < 0 || candPg >= totalPages || claimedPages.has(candPg)) continue;
        // True full-page figure pages have little body prose
        if (proseCharsOnPage(candPg) > 320) continue;
        const sc = await this.computePageGraphicScore(candPg);
        if (sc > bestScore) {
          bestScore = sc;
          bestPage = candPg;
        }
      }
      if (bestPage >= 0) {
        fig.pageIndex = bestPage;
        claimedPages.add(bestPage);
      }
    }
  }

  async loadFromNativeSDT() {
    this.setStatus("正在提取正文与图表…", "busy");
    this.stage = "native reading mode";
    this.nativeReader = Cu.waiveXrays(this.reader._internalReader);
    if (typeof this.nativeReader._setReadingMode !== "function") {
      throw new Error("当前版本没有可用的内置阅读模式。");
    }
    await this.nativeReader._setReadingMode(true, true);
    const nativeView = this.nativeReader._primarySDTView;
    if (!nativeView) throw new Error("Zotero 内置阅读模式未能解析本文，请返回 PDF 检查。");
    await nativeView.initializedPromise;
    const nativeDoc = nativeView._iframeDocument;
    const nativeContent = nativeDoc?.querySelector("#sdt-content");
    if (!nativeContent) throw new Error("未取得内置阅读器正文。");

    const structure = JSON.parse(JSON.stringify(Cu.waiveXrays(this.nativeReader._sdt.structure)));
    this.structure = structure;

    // Build refPath -> DOM element map for rich inline formatting copy
    const domByRef = new Map();
    for (const child of nativeContent.children) {
      if (child.dataset.refPath) domByRef.set(child.dataset.refPath, child);
    }

    const blockFontMeta = await this.extractBlockFontMetrics(structure);
    const extracted = ReteroCore.extractDocumentFromSDT(structure, blockFontMeta);
    this.figures = extracted.figures;
    this.refToFigureKey = extracted.refToFigureKey;
    await this.refineCrossPageFigureLocations(structure);
    this.figureMap.clear();
    for (const f of this.figures) this.figureMap.set(f.key, f);

    this.nativeParagraphTexts = [...nativeContent.children]
      .filter((e) => e.tagName === "P" && !e.classList.contains("sdt-source-crop"))
      .map((e) => e.textContent.trim());

    this.populateFigureSelect();

    let refContainer = null;
    let refCount = 0;
    this.nativeParagraphCount = 0;

    for (const p of extracted.items) {
      if (this.cancelled) return;
      this.paragraphs.push(p);

      let targetContainer = this.stream;
      if (p.isReference) {
        if (!refContainer) {
          const details = this.el("details", "", this.stream, "rt-references-group");
          this.refSummary = this.el("summary", "参考文献", details);
          refContainer = details;
        }
        targetContainer = refContainer;
        refCount++;
      }

      const cls = ["rt-paragraph"];
      if (p.isDocTitle) cls.push("rt-doc-title");
      else if (p.heading) cls.push("rt-heading");
      if (p.isMath) cls.push("rt-math");
      const node = this.el("section", "", targetContainer, cls.join(" "));
      node.dataset.pid = p.id;

      let transBtn = null;
      if (p.translatable) {
        const actions = this.el("div", "", node, "rt-para-actions");
        transBtn = this.button("译", actions, (ev) => this.translate(p, false, !!ev?.shiftKey || transBtn.textContent === "重译"), "rt-para-btn");
        transBtn.title = "翻译本段（已译时点击重译）";
      }

      const en = this.el("div", "", node, "rt-en");
      let renderedInline = false;
      for (let i = 0; i < p.parts.length; i++) {
        const refStr = p.parts[i].join(".");
        const srcEl = domByRef.get(refStr);
        if (srcEl) {
          if (renderedInline) {
            const curText = en.textContent;
            const nextText = srcEl.textContent.trimStart();
            if (/[A-Za-z]-$/.test(curText) && /^[A-Za-z0-9]/.test(nextText)) {
              const joined = ReteroCore.joinText(curText, nextText);
              if (joined === curText.slice(0, -1) + nextText) {
                this.trimTrailingHyphen(en);
              }
            } else if (curText && !/\s$/.test(curText)) {
              en.append(this.doc.createTextNode(" "));
            }
          }
          this.copySemantic(srcEl, en);
          renderedInline = true;
        }
      }
      if (!renderedInline) {
        en.textContent = p.text;
      }

      if (p.visualRefs.length) {
        const chips = this.el("div", "", node, "rt-fig-chips");
        for (const fk of p.visualRefs) {
          const fig = this.figureMap.get(fk);
          if (!fig) continue;
          const chip = this.button(fig.label, chips, () => {
            this.activate(p, false);
            this.showFigure(fig.key, true);
          }, "rt-fig-chip");
          chip.dataset.figKey = fig.key;
        }
      }

      const zh = this.el("p", "", node, "rt-zh");
      zh.hidden = true;
      const cached = this.cache[this.translationKey(p)];
      if (cached) {
        zh.textContent = cached;
        zh.hidden = false;
        node.classList.add("has-zh");
        if (transBtn) transBtn.textContent = "重译";
      }

      node.addEventListener("click", (e) => {
        if (e.target.closest("button, a")) return;
        this.activate(p, true);
      });
      node.addEventListener("dblclick", (e) => {
        if (e.target.closest("button, a") || !p.translatable) return;
        this.translate(p).catch((err) => this.setStatus(err.message, "error"));
      });

      this.nodes.set(p.id, { node, zh, transBtn });
      this.observer.observe(node);
      if (p.type === "paragraph" && !p.isReference) this.nativeParagraphCount++;
    }

    if (this.refSummary) {
      this.refSummary.textContent = `参考文献（${refCount} 条）`;
    }

    this.rebuildParagraphPageIndex();
    this.parseSource = "zotero-native-reading-mode";
    await this.nativeReader._setReadingMode(true, false);

    const bodyCount = this.paragraphs.filter((p) => p.translatable && !p.isReference).length;
    this.setStatus(
      bodyCount
        ? `${bodyCount} 段 · ${this.figures.length} 图表`
        : "未提取到正文文字，可能需要 OCR"
    );
  }

  async extractBlockFontMetrics(structure) {
    if (!this.pdf || !Array.isArray(structure?.content)) return null;
    try {
      const blocksByPage = new Map();
      for (let i = 0; i < structure.content.length; i++) {
        const b = structure.content[i];
        if (!b || b.flowClass === "excluded") continue;
        if (b.type !== "paragraph" && b.type !== "caption") continue;
        const rects = b.anchor?.pageRects;
        if (!Array.isArray(rects) || !rects.length) continue;
        const pIdx = rects[0][0];
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
        for (const r of rects) {
          if (r[0] !== pIdx) continue;
          x1 = Math.min(x1, r[1]);
          y1 = Math.min(y1, r[2]);
          x2 = Math.max(x2, r[3]);
          y2 = Math.max(y2, r[4]);
        }
        if (!Number.isFinite(x1)) continue;
        if (!blocksByPage.has(pIdx)) blocksByPage.set(pIdx, []);
        blocksByPage.get(pIdx).push({ index: i, type: b.type, rect: [x1, y1, x2, y2], sizes: [] });
      }

      const bodySizeSamples = [];
      const blockSizes = {};
      for (const [pIdx, blocks] of blocksByPage) {
        if (pIdx < 0 || pIdx >= this.pdf.numPages) continue;
        const page = await this.pdf.getPage(pIdx + 1);
        const tc = await page.getTextContent();
        const items = tc?.items || [];
        for (let k = 0; k < items.length; k++) {
          const it = items[k];
          if (!it?.str || !it.str.trim() || !it.transform) continue;
          const fs = Math.hypot(it.transform[2], it.transform[3]) || Math.abs(it.transform[0]) || 0;
          if (fs < 4 || fs > 36) continue;
          const x = it.transform[4];
          const y = it.transform[5];
          for (const b of blocks) {
            if (x >= b.rect[0] - 4 && x <= b.rect[2] + 4 && y >= b.rect[1] - 4 && y <= b.rect[3] + 4) {
              b.sizes.push(fs);
              break;
            }
          }
        }
        for (const b of blocks) {
          if (!b.sizes.length) continue;
          b.sizes.sort((a, c) => a - c);
          const med = b.sizes[b.sizes.length >> 1];
          blockSizes[b.index] = med;
          if (b.type === "paragraph" && b.sizes.length >= 12) bodySizeSamples.push(med);
        }
      }

      if (!bodySizeSamples.length) return null;
      bodySizeSamples.sort((a, b) => a - b);
      const bodyFontSize = bodySizeSamples[bodySizeSamples.length >> 1];
      const blocks = {};
      for (const [idx, fs] of Object.entries(blockSizes)) {
        blocks[idx] = {
          fontSize: fs,
          smallerThanBody: fs <= bodyFontSize * 0.91
        };
      }
      return { bodyFontSize, blocks };
    } catch (_) {
      return null;
    }
  }

  trimTrailingHyphen(container) {
    const walker = this.doc.createTreeWalker(container, 4 /* NodeFilter.SHOW_TEXT */);
    let last = null;
    while (walker.nextNode()) last = walker.currentNode;
    if (last && last.data.endsWith("-")) last.data = last.data.slice(0, -1);
  }

  copySemantic(source, parent) {
    const allowed = new Set([
      "P", "H1", "H2", "H3", "H4", "H5", "H6", "SPAN", "STRONG", "B", "EM", "I",
      "SUB", "SUP", "CODE", "PRE", "BLOCKQUOTE", "UL", "OL", "LI", "TABLE",
      "TBODY", "THEAD", "TR", "TD", "TH", "BR", "A"
    ]);
    for (const child of source.childNodes) {
      if (child.nodeType === 3) {
        parent.append(this.doc.createTextNode(child.textContent));
        continue;
      }
      if (child.nodeType !== 1 || ["SCRIPT", "STYLE", "IFRAME"].includes(child.tagName)) continue;
      const tag = allowed.has(child.tagName) ? child.tagName.toLowerCase() : "span";
      const target = this.el(tag, "", parent);
      if (tag === "a") {
        const href = child.getAttribute("href") || "";
        const refMatch = href.match(/^#sdt-(.+)$/);
        const mappedFig = refMatch ? this.refToFigureKey?.[refMatch[1]] : null;
        if (mappedFig) {
          target.className = "rt-fig-link";
          target.href = "#";
          target.addEventListener("click", (e) => {
            e.preventDefault();
            this.showFigure(mappedFig, true);
          });
        } else {
          target.removeAttribute("href");
        }
      }
      for (const attr of ["colspan", "rowspan"]) {
        if (child.hasAttribute(attr)) target.setAttribute(attr, child.getAttribute(attr));
      }
      this.copySemantic(child, target);
    }
  }

  populateFigureSelect() {
    this.figureSelect.replaceChildren();
    if (!this.figures.length) {
      this.el("option", "无图表", this.figureSelect).value = "";
      return;
    }
    for (const fig of this.figures) {
      const splitCap = Number.isInteger(fig.captionPageIndex) && fig.captionPageIndex !== fig.pageIndex;
      const pageTag = splitCap
        ? `图P${fig.pageIndex + 1} / 注P${fig.captionPageIndex + 1}`
        : `P${fig.pageIndex + 1}`;
      const opt = this.el("option", `${fig.label} · ${pageTag}`, this.figureSelect);
      opt.value = fig.key;
    }
  }

  activate(p, syncFigure = true, fromScroll = false) {
    if (!p) return;
    if (this.active?.id === p.id && !syncFigure) return;
    this.nodes.get(this.active?.id)?.node.classList.remove("rt-active");
    this.active = p;
    this.nodes.get(p.id)?.node.classList.add("rt-active");

    if (p.visualRefs?.length) {
      const fk = p.visualRefs[0];
      if (syncFigure) {
        this.lastAutoSyncedFigKey = fk;
        this.showFigure(fk, true);
      } else if (fromScroll && this.viewMode === "split" && fk !== this.lastAutoSyncedFigKey) {
        this.win.clearTimeout(this._scrollFigTimer);
        this._scrollFigTimer = this.win.setTimeout(() => {
          if (this.cancelled || this.active?.id !== p.id) return;
          this.lastAutoSyncedFigKey = fk;
          this.showFigure(fk, true);
        }, 220);
      }
    }
  }

  async showFigure(key, navigate = true) {
    const fig = this.figureMap.get(key);
    if (!fig) return;
    this.activeFigure = fig;
    this.showingCaptionPage = false;
    if (this.figureSelect) this.figureSelect.value = key;
    this.updateCapPageToggleButton();
    this.updateCaptionControls();
    if (navigate && this.reader?.navigate) {
      this.reader.navigate({ pageIndex: fig.pageIndex });
    }
  }

  updateCaptionControls() {
    if (!this.captionBtn) return;
    const fig = this.activeFigure;
    const hasCaption = !!fig?.caption?.trim();
    this.captionBtn.disabled = !hasCaption;
    this.captionBtn.title = hasCaption ? "查看并翻译当前图注" : "当前图表暂无可识别图注";
    if (!hasCaption) {
      if (this.captionPopover) this.captionPopover.hidden = true;
      return;
    }
    if (this.captionPopover && !this.captionPopover.hidden) {
      this.renderCaptionPopoverContent(fig);
    }
  }

  renderCaptionPopoverContent(fig) {
    if (!fig?.caption) return;
    this.captionTitleEl.textContent = fig.label || "图注";
    this.captionEnEl.textContent = fig.caption;
    const cached = this.cache[this.translationKey({ text: fig.caption })];
    if (cached) {
      this.captionZhEl.textContent = cached;
      this.captionZhEl.hidden = false;
      this.captionZhEl.classList.remove("rt-zh-loading", "rt-zh-error");
      if (this.captionTransBtn) this.captionTransBtn.textContent = "重译";
    } else {
      this.captionZhEl.textContent = "";
      this.captionZhEl.hidden = true;
      if (this.captionTransBtn) this.captionTransBtn.textContent = "译";
    }
  }

  async toggleCaptionPopover() {
    const fig = this.activeFigure;
    if (!fig?.caption?.trim()) {
      this.setStatus("当前图表暂无可识别图注");
      return;
    }
    if (!this.captionPopover) return;
    const opening = this.captionPopover.hidden;
    this.captionPopover.hidden = !opening;
    if (!opening) return;
    this.renderCaptionPopoverContent(fig);
    if (!this.cache[this.translationKey({ text: fig.caption })]) {
      await this.translateCaption(fig, this.captionZhEl, false);
      if (this.captionTransBtn && this.cache[this.translationKey({ text: fig.caption })]) {
        this.captionTransBtn.textContent = "重译";
      }
    }
  }

  updateCapPageToggleButton() {
    if (!this.toggleCapPageBtn) return;
    const fig = this.activeFigure;
    const hasSplit = !!fig && Number.isInteger(fig.captionPageIndex) && fig.captionPageIndex !== fig.pageIndex;
    this.toggleCapPageBtn.hidden = !hasSplit;
    if (hasSplit) {
      this.toggleCapPageBtn.textContent = this.showingCaptionPage
        ? `看图片(P${fig.pageIndex + 1})`
        : `看图注(P${fig.captionPageIndex + 1})`;
    }
  }

  toggleFigureOrCaptionPage() {
    const fig = this.activeFigure;
    if (!fig || !Number.isInteger(fig.captionPageIndex) || fig.captionPageIndex === fig.pageIndex) return;
    this.showingCaptionPage = !this.showingCaptionPage;
    this.updateCapPageToggleButton();
    const targetPage = this.showingCaptionPage ? fig.captionPageIndex : fig.pageIndex;
    this.reader?.navigate({ pageIndex: targetPage });
  }

  stepFigure(delta) {
    if (!this.figures.length) return;
    const idx = Math.max(0, this.figures.findIndex((f) => f.key === this.activeFigure?.key));
    const next = this.figures[(idx + delta + this.figures.length) % this.figures.length];
    if (next) this.showFigure(next.key, true);
  }

  setRightMode() {
    this.rightMode = "pdf";
    this.aside.classList.add("is-pdf-mode");
    if (this.pdfFrame) this.pdfFrame.hidden = false;
    if (!this.root.hidden) {
      this.doc.body.classList.add("retero-open-pdf");
    }
    this.updatePDFLayout();
    if (!this.pdfFitInitialized) {
      this.pdfFitInitialized = true;
      this.fitPDFWidth();
    }
  }

  rebuildParagraphPageIndex() {
    this.paragraphsByPage = new Map();
    for (const p of this.paragraphs) {
      const pages = new Set();
      if (Number.isInteger(p.pageIndex)) pages.add(p.pageIndex);
      if (Array.isArray(p.pageRects)) {
        for (const r of p.pageRects) {
          if (Array.isArray(r) && Number.isInteger(r[0])) pages.add(r[0]);
        }
      }
      for (const pg of pages) {
        let list = this.paragraphsByPage.get(pg);
        if (!list) {
          list = [];
          this.paragraphsByPage.set(pg, list);
        }
        list.push(p);
      }
    }
    this._hasPageIndex = true;
  }

  _setRenderedPage(pageIndex, res) {
    if (this.renderedPages.has(pageIndex)) {
      this.renderedPages.delete(pageIndex);
    }
    this.renderedPages.set(pageIndex, res);
    while (this.renderedPages.size > 8) {
      const oldestKey = this.renderedPages.keys().next().value;
      this.renderedPages.delete(oldestKey);
    }
  }

  async renderFullPageViaPDFJS(pageIndex) {
    if (this.renderedPages.has(pageIndex)) {
      const cached = this.renderedPages.get(pageIndex);
      this.renderedPages.delete(pageIndex);
      this.renderedPages.set(pageIndex, cached);
      return cached;
    }
    // 1. Prefer Zotero's crisp native _pdfRenderer (always high-res even when right PDF is zoomed out, handles JPEG2000/JBIG2)
    try {
      const renderer = Cu.waiveXrays(this.nativeReader?._primaryView?._pdfRenderer);
      const viewRect = this.structure?.catalog?.pages?.[pageIndex]?.viewRect || [0, 0, 612, 792];
      if (renderer && typeof renderer.renderRegionCrops === "function") {
        const out = await renderer.renderRegionCrops(
          pageIndex,
          Cu.cloneInto([viewRect], this.pdfWindow)
        );
        const list = Cu.waiveXrays(out);
        if (typeof list?.[0] === "string" && list[0].startsWith("data:image/")) {
          const res = { url: list[0], logicalWidth: Math.round(viewRect[2] - viewRect[0]) };
          this._setRenderedPage(pageIndex, res);
          return res;
        }
      }
    } catch (_) {}

    // 2. Fallback: copy Zotero's already-rendered native PDF.js page canvas
    try {
      const pv = this.pdfWindow?.PDFViewerApplication?.pdfViewer?.getPageView(pageIndex);
      if (pv?.canvas?.width > 0 && pv?.canvas?.height > 0) {
        const url = pv.canvas.toDataURL("image/png");
        if (url && url.startsWith("data:image/")) {
          const res = { url, logicalWidth: pv.canvas.width };
          this._setRenderedPage(pageIndex, res);
          return res;
        }
      }
    } catch (_) {}

    return null;
  }

  invalidateConfigCache() {
    this._cfg = null;
    this._cfgSig = "";
    this._tkeyCache?.clear?.();
  }

  config() {
    if (this._cfg) return this._cfg;
    let s;
    try {
      const raw = JSON.parse(Zotero.Prefs.get("retero.settings", true) || '{"provider":"mymemory"}');
      s = ReteroCore.normalizeSettings(raw);
    } catch (_) {
      s = ReteroCore.normalizeSettings({ provider: "mymemory" });
    }
    this._cfg = s;
    this._cfgSig = JSON.stringify([3, s.provider, s.base, s.model, s.appId || ""]);
    return s;
  }

  translationKey(p) {
    const s = this.config();
    const pid = p?.id;
    if (pid) {
      const ck = `${this._cfgSig}\0${pid}`;
      const hit = this._tkeyCache.get(ck);
      if (hit) return hit;
      const md5 = Zotero.Utilities.Internal.md5(
        JSON.stringify([3, s.provider, s.base, s.model, s.appId || "", p.text])
      );
      this._tkeyCache.set(ck, md5);
      return md5;
    }
    return Zotero.Utilities.Internal.md5(
      JSON.stringify([3, s.provider, s.base, s.model, s.appId || "", p?.text || ""])
    );
  }

  _setTimer(fn, ms) {
    if (typeof this.win?.setTimeout === "function") return this.win.setTimeout(fn, ms);
    const main = Zotero?.getMainWindow?.();
    if (typeof main?.setTimeout === "function") return main.setTimeout(fn, ms);
    if (typeof setTimeout === "function") return setTimeout(fn, ms);
    return null;
  }

  _clearTimer(id) {
    if (id == null) return;
    if (typeof this.win?.clearTimeout === "function") return this.win.clearTimeout(id);
    const main = Zotero?.getMainWindow?.();
    if (typeof main?.clearTimeout === "function") return main.clearTimeout(id);
    if (typeof clearTimeout === "function") return clearTimeout(id);
  }

  _writeCacheNow() {
    this._saveDirty = false;
    this.saving = (this.saving || Promise.resolve())
      .catch(() => {})
      .then(() =>
        Zotero.File.putContentsAsync(
          this.cachePath,
          JSON.stringify({ translations: this.cache, figures: this.cropStore })
        )
      );
    return this.saving;
  }

  async save(immediate = false) {
    this._saveDirty = true;
    if (immediate) {
      this._clearTimer(this._saveTimer);
      this._saveTimer = null;
      return this._writeCacheNow();
    }
    this._clearTimer(this._saveTimer);
    this._saveTimer = this._setTimer(() => {
      this._saveTimer = null;
      if (this._saveDirty) this._writeCacheNow();
    }, 1500);
    return this.saving || Promise.resolve();
  }

  flushSave() {
    this._clearTimer(this._saveTimer);
    this._saveTimer = null;
    if (this._saveDirty) return this._writeCacheNow();
    return this.saving || Promise.resolve();
  }

  readAppearance() {
    try {
      return Object.assign(
        { fontSize: 17, splitRatio: 56, displayMode: "bilingual" },
        JSON.parse(Zotero.Prefs.get("retero.appearance", true) || "{}")
      );
    } catch (_) {
      return { fontSize: 17, splitRatio: 56, displayMode: "bilingual" };
    }
  }

  persistAppearance() {
    Zotero.Prefs.set("retero.appearance", JSON.stringify(this.appearance), true);
  }

  setFontSize(value, persist = true) {
    const size = Math.max(12, Math.min(28, Number(value) || 17));
    this.root.style.setProperty("--rt-font-size", size + "px");
    this.fontSelect.value = String(size);
    this.appearance.fontSize = size;
    if (persist) this.persistAppearance();
  }

  setDisplayMode(mode, persist = true) {
    const valid = ["bilingual", "zh", "en"].includes(mode) ? mode : "bilingual";
    this.root.dataset.mode = valid;
    for (const [id, btn] of Object.entries(this.modeButtons || {})) {
      btn.classList.toggle("is-active", id === valid);
    }
    this.appearance.displayMode = valid;
    if (persist) this.persistAppearance();
  }

  setSplitRatio(value, persist = true, relayoutPDF = true) {
    const ratio = Math.max(25, Math.min(75, Number(value) || 56));
    this.root.style.setProperty("--rt-left", ratio + "%");
    this.appearance.splitRatio = ratio;
    this.divider.setAttribute("aria-valuenow", String(Math.round(ratio)));
    if (persist) this.persistAppearance();
    if (relayoutPDF) this.updatePDFLayout();
  }

  bindDivider() {
    let dragging = false;
    this.divider.addEventListener("pointerdown", (e) => {
      dragging = true;
      this.divider.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    this.divider.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const r = this.grid.getBoundingClientRect();
      this.setSplitRatio(((e.clientX - r.left) / r.width) * 100, false, false);
    });
    const finishDrag = () => {
      if (!dragging) return;
      dragging = false;
      this.persistAppearance();
      this.updatePDFLayout();
    };
    this.divider.addEventListener("pointerup", finishDrag);
    this.divider.addEventListener("pointercancel", finishDrag);
    this.divider.addEventListener("keydown", (e) => {
      if (!["ArrowLeft", "ArrowRight", "Home"].includes(e.key)) return;
      e.preventDefault();
      this.setSplitRatio(e.key === "Home" ? 50 : this.appearance.splitRatio + (e.key === "ArrowRight" ? 2 : -2));
    });
    this.divider.addEventListener("dblclick", () => this.setSplitRatio(50));
  }

  updatePDFLayout() {
    if (this.cancelled || this.root.hidden || !this.pdfFrame) return;
    const r = this.pdfFrame.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    this.doc.body.style.setProperty("--rt-pdf-left", r.left + "px");
    this.doc.body.style.setProperty("--rt-pdf-top", r.top + "px");
    const viewer = this.pdfViewer || (this.pdfViewer = this.pdfWindow?.PDFViewerApplication?.pdfViewer);
    if (viewer) this.pdfPercent.value = String(Math.round(viewer.currentScale * 100));
  }

  setViewMode(mode) {
    this.viewMode = mode === "pdf-overlay" ? "pdf-overlay" : "split";
    const isOverlay = this.viewMode === "pdf-overlay";
    for (const [id, btn] of Object.entries(this.viewModeButtons || {})) {
      btn.classList.toggle("is-active", id === this.viewMode);
    }
    if (this.modeSeg) this.modeSeg.hidden = isOverlay;
    if (this.fontSelect) this.fontSelect.hidden = isOverlay;
    if (this.transPrimaryBtn) this.transPrimaryBtn.textContent = isOverlay ? "译本页" : "译本段";
    if (this.stream) this.stream.hidden = isOverlay;
    if (this.pdfTransPane) this.pdfTransPane.hidden = !isOverlay;
    this.article.classList.toggle("is-pdf-trans", isOverlay);

    if (isOverlay) {
      this.setRightMode();
      this.bindPDFOverlayEvents();
      const curPg = Math.max(0, (this.pdfWindow?.PDFViewerApplication?.pdfViewer?.currentPageNumber || 1) - 1);
      this.overlayPageIndex = curPg;
      this.renderPDFOverlays();
      this.setStatus("左栏 PDF 覆盖译文 · 右栏原版 PDF");
    } else {
      this.updatePDFLayout();
    }
  }

  bindPDFOverlayEvents() {
    if (this.pdfOverlayBound || !this.pdfWindow) return;
    this.pdfOverlayBound = true;
    const bus = this.pdfWindow.PDFViewerApplication?.eventBus;
    this.pdfOverlayHandler = (ev) => {
      if (this.viewMode !== "pdf-overlay" || this.root.hidden) return;
      const pg = Math.max(0, ((ev?.pageNumber || this.pdfWindow.PDFViewerApplication?.pdfViewer?.currentPageNumber || 1) - 1));
      if (pg !== this.overlayPageIndex) {
        this.overlayPageIndex = pg;
        this.renderPDFOverlays();
      }
    };
    if (bus && typeof bus.on === "function") {
      bus.on("pagechanging", this.pdfOverlayHandler);
    }
  }

  clearPDFOverlays() {
    this.pdfTransObserver?.disconnect();
    this.pdfTransObserver = null;
    this.visibleOverlayPages?.clear?.();
    if (this.pdfTransPane) this.pdfTransPane.replaceChildren();
  }

  splitPageRectsByColumn(rects, viewRect) {
    const midX = (viewRect[0] + viewRect[2]) / 2;
    const vw = viewRect[2] - viewRect[0] || 612;
    const groups = { full: null, left: null, right: null };
    const merge = (key, r) => {
      const g = groups[key];
      if (g) {
        g[0] = Math.min(g[0], r[1]);
        g[1] = Math.min(g[1], r[2]);
        g[2] = Math.max(g[2], r[3]);
        g[3] = Math.max(g[3], r[4]);
      } else {
        groups[key] = [r[1], r[2], r[3], r[4]];
      }
    };
    for (const r of rects) {
      const rw = r[3] - r[1];
      if (rw > vw * 0.56) merge("full", r);
      else if ((r[1] + r[3]) / 2 < midX) merge("left", r);
      else merge("right", r);
    }
    return [groups.left, groups.right, groups.full].filter(Boolean);
  }

  async renderSingleOverlayPage(stage, pageIdx) {
    if (this.cancelled || this.viewMode !== "pdf-overlay") return;
    if (!stage.dataset.imgLoaded) {
      const rendered = await this.renderFullPageViaPDFJS(pageIdx);
      if (this.cancelled || this.viewMode !== "pdf-overlay") return;
      if (rendered?.url) {
        let img = stage.querySelector("img.rt-pdf-trans-img");
        if (!img) img = this.el("img", "", stage, "rt-pdf-trans-img");
        img.src = rendered.url;
        img.draggable = false;
        stage.dataset.imgLoaded = "1";
      }
    }

    let layer = stage.querySelector(".rt-pdf-overlay-layer");
    if (!layer) layer = this.el("div", "", stage, "rt-pdf-overlay-layer");
    layer.replaceChildren();

    const pagesCatalog = this.structure?.catalog?.pages || [];
    const viewRect = pagesCatalog[pageIdx]?.viewRect || [0, 0, 612, 792];
    const vw = viewRect[2] - viewRect[0] || 612;
    const vh = viewRect[3] - viewRect[1] || 792;

    const pageParagraphs = this._hasPageIndex
      ? (this.paragraphsByPage.get(pageIdx) || [])
      : this.paragraphs;
    for (const p of pageParagraphs) {
      if (!p.translatable || p.isReference || !p.pageRects?.length) continue;
      const onThisPage = p.pageRects.filter((r) => Array.isArray(r) && r.length === 5 && r[0] === pageIdx);
      if (!onThisPage.length) continue;

      const colRects = this.splitPageRectsByColumn(onThisPage, viewRect);
      const cached = this.cache[this.translationKey(p)];
      const totalArea = colRects.reduce((acc, cr) => acc + Math.max(1, (cr[2] - cr[0]) * (cr[3] - cr[1])), 0);
      let charOffset = 0;

      for (let ci = 0; ci < colRects.length; ci++) {
        const [x1, y1, x2, y2] = colRects[ci];
        const leftPct = Math.max(0, ((x1 - viewRect[0]) / vw) * 100);
        const topPct = Math.max(0, ((viewRect[3] - y2) / vh) * 100);
        const widthPct = Math.min(100 - leftPct, ((x2 - x1) / vw) * 100);
        const heightPct = Math.min(100 - topPct, ((y2 - y1) / vh) * 100);
        if (widthPct < 2 || heightPct < 0.8) continue;

        const box = this.el("div", "", layer, "rt-pdf-overlay-box");
        box.style.left = leftPct.toFixed(2) + "%";
        box.style.top = topPct.toFixed(2) + "%";
        box.style.width = widthPct.toFixed(2) + "%";
        box.style.height = heightPct.toFixed(2) + "%";

        if (cached) {
          const sliceLen = ci === colRects.length - 1
            ? cached.length - charOffset
            : Math.max(1, Math.round(cached.length * (((x2 - x1) * (y2 - y1)) / totalArea)));
          const partText = cached.slice(charOffset, charOffset + sliceLen);
          charOffset += sliceLen;
          box.classList.add("has-zh");
          box.textContent = partText;
          const estW = Math.max(160, stage.clientWidth || 500) * (widthPct / 100);
          const estH = Math.max(220, (stage.clientWidth || 500) * (vh / vw)) * (heightPct / 100);
          const areaPerChar = (estW * estH) / Math.max(1, partText.length * 1.5);
          box.style.fontSize = Math.max(8.5, Math.min(12.5, Math.sqrt(areaPerChar))).toFixed(1) + "px";
          box.title = "点击切换显示原文 / 译文";
        } else {
          box.title = "点击翻译此段并覆盖显示";
        }

        box.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (box.classList.contains("has-zh")) {
            box.classList.toggle("is-peek");
          } else {
            this.translate(p).then(() => this.renderSingleOverlayPage(stage, pageIdx)).catch((err) => this.setStatus(err.message, "error"));
          }
        });
      }
    }
  }

  refreshOverlayPages(p) {
    if (this.cancelled || this.viewMode !== "pdf-overlay" || !this.pdfTransPane?.children?.length || !p) return;
    const pages = new Set();
    if (Number.isInteger(p.pageIndex)) pages.add(p.pageIndex);
    if (Array.isArray(p.pageRects)) {
      for (const r of p.pageRects) {
        if (Array.isArray(r) && Number.isInteger(r[0])) pages.add(r[0]);
      }
    }
    for (const pg of pages) {
      const stage = this.pdfTransPane.children[pg];
      if (stage && stage.dataset.imgLoaded) {
        this.renderSingleOverlayPage(stage, pg);
      }
    }
  }

  async renderPDFOverlays() {
    if (this.cancelled || this.viewMode !== "pdf-overlay" || !this.pdfTransPane) return;
    const totalPages = this.pdf?.numPages || 1;
    const pagesCatalog = this.structure?.catalog?.pages || [];

    // Rebuild continuous scrollable page list if not yet built
    if (this.pdfTransPane.children.length !== totalPages) {
      this.pdfTransObserver?.disconnect();
      this.visibleOverlayPages.clear();
      this.pdfTransPane.replaceChildren();

      this.pdfTransObserver = new this.win.IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const pg = Number(entry.target.dataset.pageIndex);
            if (entry.isIntersecting) {
              this.visibleOverlayPages.set(pg, entry.intersectionRatio ?? 0);
              this.overlayPageIndex = pg;
              this.renderSingleOverlayPage(entry.target, pg);
            } else {
              this.visibleOverlayPages.delete(pg);
              if (entry.target.dataset.imgLoaded) {
                const img = entry.target.querySelector("img.rt-pdf-trans-img");
                if (img) img.removeAttribute("src");
                delete entry.target.dataset.imgLoaded;
              }
            }
          }
        },
        { root: this.article, rootMargin: "300px 0px 300px 0px", threshold: [0, 0.01, 0.25, 0.5, 0.75, 1] }
      );

      for (let i = 0; i < totalPages; i++) {
        const vr = pagesCatalog[i]?.viewRect || [0, 0, 612, 792];
        const ratio = ((vr[3] - vr[1]) / (vr[2] - vr[0] || 612)) || 1.294;
        const stage = this.el("div", "", this.pdfTransPane, "rt-pdf-trans-page");
        stage.dataset.pageIndex = String(i);
        stage.style.aspectRatio = `1 / ${ratio.toFixed(4)}`;
        this.pdfTransObserver.observe(stage);
      }

      const targetIdx = Math.max(0, Math.min(totalPages - 1, this.overlayPageIndex ?? 0));
      const targetStage = this.pdfTransPane.children[targetIdx];
      if (targetStage) {
        this.renderSingleOverlayPage(targetStage, targetIdx);
        targetStage.scrollIntoView({ block: "start" });
      }
      return;
    }

    // Refresh overlays on already-loaded pages
    for (const stage of this.pdfTransPane.children) {
      if (stage.dataset.imgLoaded) {
        this.renderSingleOverlayPage(stage, Number(stage.dataset.pageIndex));
      }
    }
  }

  getVisibleOverlayPageIndex() {
    if (this.visibleOverlayPages?.size) {
      let bestIdx = null;
      let bestRatio = -1;
      for (const [pg, ratio] of this.visibleOverlayPages) {
        if (ratio > bestRatio) {
          bestRatio = ratio;
          bestIdx = pg;
        }
      }
      if (bestIdx !== null) return bestIdx;
    }
    return this.overlayPageIndex ?? Math.max(0, (this.pdfWindow?.PDFViewerApplication?.pdfViewer?.currentPageNumber || 1) - 1);
  }

  async runBatch(items, { onProgress, onItemSuccess, onFinished }) {
    this.batch = true;
    this.stop = false;
    if (this.stopBtn) this.stopBtn.hidden = false;
    let okCount = 0;
    let failCount = 0;
    let consecutiveFails = 0;
    let fatalReason = "";
    try {
      for (let i = 0; i < items.length; i++) {
        if (this.stop || this.cancelled) break;
        const p = items[i];
        onProgress?.(i, items.length, p);
        try {
          await this.translate(p, true);
          okCount++;
          consecutiveFails = 0;
          onItemSuccess?.(p);
        } catch (e) {
          if (e?.name === "AbortError" || this.stop || this.cancelled) break;
          failCount++;
          consecutiveFails++;
          if (ReteroCore.isFatalBatchError(e)) {
            fatalReason = e.message;
            break;
          }
          if (consecutiveFails >= 3) {
            fatalReason = `连续失败 ${consecutiveFails} 段，已停止（${e.message}）`;
            break;
          }
        }
      }
      if (this.stop || this.cancelled) {
        this.setStatus(`已停止（成功 ${okCount} / 失败 ${failCount}，已完成部分已缓存）`);
      } else if (fatalReason) {
        this.setStatus(`已停止：${fatalReason}（成功 ${okCount} / 失败 ${failCount}）`, "error");
      } else if (failCount > 0) {
        this.setStatus(`成功 ${okCount} / 失败 ${failCount}，可再次点击重试失败段`, "error");
      } else {
        onFinished?.(okCount);
      }
      return { okCount, failCount, fatalReason };
    } finally {
      this.batch = false;
      if (this.stopBtn) this.stopBtn.hidden = true;
      await this.flushSave().catch(() => {});
    }
  }

  async translateCurrentPDFPage() {
    if (this.batch || this.busy) throw new Error("已有翻译任务正在运行。");
    const curPageIdx = this.getVisibleOverlayPageIndex();
    const candidates = this._hasPageIndex
      ? (this.paragraphsByPage.get(curPageIdx) || [])
      : this.paragraphs.filter((p) => p.pageIndex === curPageIdx || p.pageRects?.some((r) => Array.isArray(r) && r[0] === curPageIdx));
    const todo = candidates.filter(
      (p) =>
        p.translatable !== false &&
        !p.isReference &&
        !this.cache[this.translationKey(p)]
    );
    if (!todo.length) {
      this.renderPDFOverlays();
      this.setStatus(`第 ${curPageIdx + 1} 页已全部翻译`);
      return { okCount: 0, failCount: 0, fatalReason: "" };
    }
    return this.runBatch(todo, {
      onProgress: (i, total) => this.setStatus(`正在翻译第 ${curPageIdx + 1} 页 (${i + 1}/${total})`, "busy"),
      onItemSuccess: (p) => this.refreshOverlayPages(p),
      onFinished: (okCount) => this.setStatus(`第 ${curPageIdx + 1} 页翻译完成（成功 ${okCount} 段）`)
    });
  }

  setVisible(visible) {
    this.root.hidden = !visible;
    this.doc.body.classList.toggle("retero-open", visible);
    this.doc.body.classList.toggle("retero-open-pdf", visible);
    if (visible) {
      this.updatePDFLayout();
      if (this.viewMode === "pdf-overlay") this.renderPDFOverlays();
    }
  }

  setPDFScale(scale) {
    const viewer = this.pdfViewer || (this.pdfViewer = this.pdfWindow?.PDFViewerApplication?.pdfViewer);
    if (!viewer) return;
    this.pdfFit = false;
    viewer.currentScale = Math.max(0.25, Math.min(4, Number(scale) || 1));
    this.pdfPercent.value = String(Math.round(viewer.currentScale * 100));
  }

  zoomPDF(factor) {
    const viewer = this.pdfViewer || (this.pdfViewer = this.pdfWindow?.PDFViewerApplication?.pdfViewer);
    if (viewer) this.setPDFScale(viewer.currentScale * factor);
  }

  fitPDFWidth() {
    this.pdfViewer = this.pdfWindow?.PDFViewerApplication?.pdfViewer;
    if (!this.pdfViewer) return;
    this.pdfFit = true;
    this.updatePDFLayout();
    this.pdfViewer.currentScaleValue = "page-width";
    this.pdfPercent.value = String(Math.round(this.pdfViewer.currentScale * 100));
  }

  async waitRetryDelay(realm, delayMs, signal) {
    if (delayMs <= 0) return;
    if (signal?.aborted) throw new (realm.DOMException || Error)("Aborted", "AbortError");
    await new Promise((resolve, reject) => {
      let timer = null;
      const onAbort = () => {
        if (timer != null) realm.clearTimeout(timer);
        signal?.removeEventListener?.("abort", onAbort);
        reject(new (realm.DOMException || Error)("Aborted", "AbortError"));
      };
      signal?.addEventListener?.("abort", onAbort, { once: true });
      timer = realm.setTimeout(() => {
        signal?.removeEventListener?.("abort", onAbort);
        resolve();
      }, delayMs);
    });
  }

  async fetchWithRetry(realm, url, options, controller) {
    const retryable = new Set([429, 500, 502, 503, 504]);
    const maxRetries = 3;
    let response = await realm.fetch(url, options);
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      if (response.ok || !retryable.has(response.status) || controller.signal.aborted) break;
      const retryAfter = ReteroCore.parseRetryAfterMs(response.headers?.get?.("Retry-After"));
      const delayMs = retryAfter !== null ? retryAfter : Math.min(10000, 900 * Math.pow(2, attempt));
      await this.waitRetryDelay(realm, delayMs, controller.signal);
      if (controller.signal.aborted) break;
      response = await realm.fetch(url, options);
    }
    return response;
  }

  async readResponsePayload(response) {
    if (typeof response?.text === "function") {
      try {
        const rawText = await response.text();
        if (!rawText) return { data: null, rawText: "" };
        try {
          return { data: JSON.parse(rawText), rawText };
        } catch (_) {
          return { data: null, rawText };
        }
      } catch (_) {}
    }
    if (typeof response?.json === "function") {
      try {
        const data = await response.json();
        return { data, rawText: "" };
      } catch (_) {}
    }
    return { data: null, rawText: "" };
  }

  async performTranslation(text, context, controller, realm, overrideCfg = null, overrideSecret = null) {
    const s = overrideCfg ? ReteroCore.normalizeSettings(overrideCfg) : this.config();
    const meta = ReteroCore.getProviderMeta(s.provider || "mymemory");
    const isLocalOpenAI = meta.id === "openai" && ReteroCore.isLocalEndpoint(s.base || meta.defaultBase);
    let secret = "";
    if (meta.auth !== "none") {
      if (typeof overrideSecret === "string" && overrideSecret.trim()) {
        secret = overrideSecret.trim();
      } else {
        secret = await this.getSecret(meta.id, s.base || meta.defaultBase, s);
      }
      if (!secret && !isLocalOpenAI) {
        if (!overrideCfg && this.root) this.settings(meta.id);
        throw new Error(`请先保存 ${meta.shortName} 当前地址的密钥。`);
      }
    }
    if (meta.auth === "appid_secret" && !s.appId) {
      if (!overrideCfg && this.root) this.settings(meta.id);
      throw new Error(`请先填写 ${meta.shortName} 的应用 ID。`);
    }
    if (meta.auth === "key_model" && (!s.model || !(s.base || meta.defaultBase))) {
      if (!overrideCfg && this.root) this.settings(meta.id);
      throw new Error(`请完善 ${meta.shortName} 的接口与模型名称。`);
    }

    const requests = await ReteroCore.buildProviderRequests(meta, s, text, context, secret, {
      crypto: realm.crypto || (typeof crypto !== "undefined" ? crypto : undefined)
    });
    const outputs = [];
    for (const req of requests) {
      if (controller.signal.aborted) throw new (realm.DOMException || Error)("Aborted", "AbortError");
      const response = await this.fetchWithRetry(
        realm,
        req.url,
        { ...req.init, signal: controller.signal },
        controller
      );
      const status = typeof response.status === "number" ? response.status : (response.ok ? 200 : 500);
      const { data, rawText } = await this.readResponsePayload(response);
      try {
        const parsed = ReteroCore.parseProviderResponse(meta, status, data);
        outputs.push(parsed.text);
      } catch (err) {
        if (!response.ok) {
          const detailRaw = data?.error?.message || data?.message || data?.error_msg || rawText || "";
          const detail = ReteroCore.sanitizeErrorText(detailRaw, [secret, s.appId], 200);
          if (detail && !err.message.includes(detail)) {
            err = new Error(`${err.message}（${detail}）`);
          }
          err.status = status;
        }
        throw err;
      }
    }
    return outputs.length === 1 ? outputs[0] : ReteroCore.joinTranslatedChunks(outputs);
  }

  async translate(p, inBatch = false, force = false) {
    if (!p || p.translatable === false) return;
    if ((this.busy || this.batch) && !inBatch) throw new Error("正在翻译，请稍候或停止。");
    const key = this.translationKey(p);
    const entry = this.nodes.get(p.id);
    if (!force && this.cache[key]) {
      entry.zh.textContent = this.cache[key];
      entry.zh.hidden = false;
      entry.zh.classList?.remove?.("rt-zh-loading", "rt-zh-error");
      entry.node?.classList?.add?.("has-zh");
      if (entry.transBtn) entry.transBtn.textContent = "重译";
      return;
    }

    const realm = Zotero.getMainWindow();
    const controller = new realm.AbortController();
    this.activeRequests.add(controller);
    const timeout = realm.setTimeout(() => controller.abort(), 120000);
    if (entry?.zh) {
      entry.zh.textContent = "正在翻译…";
      entry.zh.hidden = false;
      entry.zh.classList?.add?.("rt-zh-loading");
      entry.zh.classList?.remove?.("rt-zh-error");
    }
    this.busy = true;

    try {
      const idx = this.paragraphs.indexOf(p);
      const context = this.paragraphs
        .slice(Math.max(0, idx - 1), idx + 2)
        .filter((x) => x !== p && !x.isReference)
        .map((x) => x.text)
        .join("\n");
      const result = await this.performTranslation(p.text, context, controller, realm);
      this.cache[key] = result;
      if (entry?.zh) {
        entry.zh.textContent = result;
        entry.zh.classList?.remove?.("rt-zh-loading", "rt-zh-error");
      }
      entry?.node?.classList?.add?.("has-zh");
      if (entry?.transBtn) entry.transBtn.textContent = "重译";
      await this.save(!inBatch);
    } catch (e) {
      if (entry?.zh) {
        entry.zh.textContent = e.name === "AbortError" ? "翻译已停止或超时，可重试。" : e.message;
        entry.zh.classList?.remove?.("rt-zh-loading");
        entry.zh.classList?.add?.("rt-zh-error");
      }
      throw e;
    } finally {
      realm.clearTimeout(timeout);
      this.busy = false;
      this.activeRequests.delete(controller);
    }
  }

  async translateCaption(fig, zhEl, force = false) {
    if (!fig?.caption) return;
    const key = this.translationKey({ text: fig.caption });
    if (!force && this.cache[key]) {
      zhEl.textContent = this.cache[key];
      zhEl.hidden = false;
      zhEl.classList?.remove?.("rt-zh-loading", "rt-zh-error");
      return;
    }
    const realm = Zotero.getMainWindow();
    const controller = new realm.AbortController();
    this.activeRequests.add(controller);
    const timeout = realm.setTimeout(() => controller.abort(), 120000);
    zhEl.textContent = "正在翻译图注…";
    zhEl.hidden = false;
    zhEl.classList?.add?.("rt-zh-loading");
    zhEl.classList?.remove?.("rt-zh-error");
    try {
      const result = await this.performTranslation(fig.caption, "", controller, realm);
      this.cache[key] = result;
      zhEl.textContent = result;
      zhEl.classList?.remove?.("rt-zh-loading", "rt-zh-error");
      await this.save(true);
    } catch (e) {
      zhEl.textContent = e.name === "AbortError" ? "图注翻译已停止或超时。" : e.message;
      zhEl.classList?.remove?.("rt-zh-loading");
      zhEl.classList?.add?.("rt-zh-error");
    } finally {
      realm.clearTimeout(timeout);
      this.activeRequests.delete(controller);
    }
  }

  async translateAll() {
    if (this.batch || this.busy) throw new Error("已有翻译任务正在运行。");
    const s = this.config();
    const meta = ReteroCore.getProviderMeta(s.provider || "mymemory");
    if (meta.auth === "key_model" && (!s.model || !(s.base || meta.defaultBase))) {
      this.settings(meta.id);
      return;
    }
    const allTodo = this.paragraphs.filter((p) => p.translatable !== false && !p.isReference);
    if (!allTodo.length) return;

    // Prioritize from the currently reading paragraph downward, then wrap around
    const startIdx = Math.max(0, allTodo.indexOf(this.active));
    const ordered = [...allTodo.slice(startIdx), ...allTodo.slice(0, startIdx)];
    const pending = ordered.filter((p) => !this.cache[this.translationKey(p)]);
    if (!pending.length) {
      this.refreshTranslationsView();
      this.setStatus("当前引擎已全部缓存译文");
      return { okCount: 0, failCount: 0, fatalReason: "" };
    }

    const confirmText = meta.free
      ? `将使用 ${meta.shortName} 从当前阅读位置起翻译 ${pending.length} 个未译正文段（已跳过参考文献与已缓存段落）。免费接口存在限额/频率限制，是否开始？`
      : `将使用 ${meta.shortName} 翻译 ${pending.length} 个未译正文段（已自动跳过参考文献与公式），并按服务商规则计费。是否开始？`;
    if (!this.win.confirm(confirmText)) return;

    for (const p of ordered) {
      if (this.cache[this.translationKey(p)]) await this.translate(p, true);
    }

    return this.runBatch(pending, {
      onProgress: (i, total) => this.setStatus(`翻译中 ${i + 1}/${total}（${meta.shortName}）`, "busy"),
      onItemSuccess: (p) => {
        if (this.viewMode === "pdf-overlay") this.refreshOverlayPages(p);
      },
      onFinished: (okCount) => this.setStatus(`全文翻译完成（成功 ${okCount} 段）`)
    });
  }

  settings(initialProviderId = null) {
    for (const d of this.root.querySelectorAll("dialog.rt-dialog")) d.remove();
    const old = this.config();
    const dialog = this.el("dialog", "", this.root, "rt-dialog");
    this.el("h2", "翻译引擎设置", dialog);
    const form = this.el("form", "", dialog);
    form.method = "dialog";

    const field = (label, type, value) => {
      const wrap = this.el("label", label, form);
      const input = this.el(type === "select" ? "select" : "input", "", wrap);
      if (type !== "select") input.type = type;
      input.value = value || "";
      return input;
    };

    const provider = field("翻译引擎", "select", "");
    this.populateGroupedProviderSelect(provider, false);
    provider.value = initialProviderId || old.provider || "mymemory";

    // OpenAI-compatible 1-click presets select
    const preset = field("兼容服务预设（可选）", "select", "");
    this.el("option", "自定义 / 保持当前", preset).value = "";
    for (const p of ReteroCore.OPENAI_PRESETS) {
      const po = this.el("option", p.label, preset);
      po.value = p.label;
    }

    const appId = field("应用 ID（APP ID / appKey）", "text", "");
    const base = field("接口地址（Base URL，留空用默认）", "url", "");
    const model = field("模型名称", "text", "");
    const modelRow = this.el("div", "", form, "rt-preset-row");
    const api = field("API Key / 密钥（留空保留已存密钥）", "password", "");
    api.autocomplete = "off";

    const keyStatus = this.el("div", "", form, "rt-key-status");
    const hint = this.el("p", "", form, "rt-dialog-hint");
    const testResult = this.el("p", "", form, "rt-test-result");
    testResult.hidden = true;

    const drafts = {};
    for (const [k, v] of Object.entries(old.providers || {})) drafts[k] = { ...v };
    let activeProviderId = provider.value;

    const stashDraft = () => {
      const prevMeta = ReteroCore.getProviderMeta(activeProviderId);
      drafts[activeProviderId] = {
        base: base.value.trim(),
        model: prevMeta.auth === "key_model" ? model.value.trim() : "",
        appId: prevMeta.auth === "appid_secret" ? appId.value.trim() : ""
      };
    };

    const updateKeyBadge = () => {
      const meta = ReteroCore.getProviderMeta(provider.value);
      if (meta.auth === "none") {
        keyStatus.textContent = "免密服务，无需配置 API Key";
        return;
      }
      if (meta.id === "openai" && ReteroCore.isLocalEndpoint(base.value.trim())) {
        keyStatus.textContent = "本地接口（localhost），无需 API Key";
        return;
      }
      keyStatus.textContent = this.hasSavedSecret(meta.id, base.value.trim(), old)
        ? "状态：已保存该地址密钥（留空即可继续沿用）"
        : "状态：尚未保存当前地址密钥";
    };

    preset.addEventListener("change", () => {
      const hit = ReteroCore.OPENAI_PRESETS.find((p) => p.label === preset.value);
      if (!hit) return;
      base.value = hit.base;
      model.value = hit.model;
      stashDraft();
      updateKeyBadge();
    });

    const updateFields = (fromSwitch = false) => {
      if (fromSwitch) stashDraft();
      activeProviderId = provider.value;
      const meta = ReteroCore.getProviderMeta(provider.value);
      const saved = drafts[meta.id] || {};
      base.value = saved.base !== undefined && saved.base !== "" ? saved.base : (meta.defaultBase || "");
      model.value = meta.auth === "key_model" ? (saved.model || meta.defaultModel || "") : "";
      appId.value = meta.auth === "appid_secret" ? (saved.appId || "") : "";

      const needAppId = meta.auth === "appid_secret";
      const needModel = meta.auth === "key_model";
      const needKey = meta.auth !== "none";
      const showBase = meta.id !== "mymemory";

      preset.disabled = meta.id !== "openai";
      preset.parentElement.hidden = meta.id !== "openai";
      preset.value = "";
      appId.disabled = !needAppId;
      appId.parentElement.hidden = !needAppId;
      model.disabled = !needModel;
      model.parentElement.hidden = !needModel;
      api.disabled = !needKey;
      api.parentElement.hidden = !needKey;
      base.disabled = !showBase;
      base.parentElement.hidden = !showBase;
      base.placeholder = meta.defaultBase || "留空自动识别";
      model.placeholder = meta.defaultModel || "";
      hint.textContent = meta.hint;
      testResult.hidden = true;

      modelRow.replaceChildren();
      if (needModel && meta.models?.length) {
        modelRow.hidden = false;
        this.el("span", "常用模型：", modelRow, "rt-preset-label");
        for (const mName of meta.models) {
          const mb = this.el("button", mName, modelRow, "rt-preset-chip");
          mb.type = "button";
          mb.addEventListener("click", () => {
            model.value = mName;
            stashDraft();
          });
        }
      } else {
        modelRow.hidden = true;
      }
      updateKeyBadge();
    };

    provider.addEventListener("change", () => updateFields(true));
    base.addEventListener("input", () => {
      stashDraft();
      updateKeyBadge();
    });
    updateFields(false);

    this.el(
      "p",
      "各引擎配置独立保存，切换互不覆盖；密钥安全存于 Zotero 登录管理器，绝不上传 PDF 原文或图片。",
      form,
      "rt-dialog-note"
    );
    const error = this.el("p", "", form, "rt-error");
    const actions = this.el("div", "", form, "rt-dialog-actions");

    const testBtn = this.el("button", "测试连接", actions, "rt-btn-subtle");
    testBtn.type = "button";
    testBtn.addEventListener("click", async () => {
      error.textContent = "";
      testResult.hidden = false;
      testResult.className = "rt-test-result";
      testResult.textContent = "正在测试…";
      testBtn.disabled = true;
      const realm = Zotero.getMainWindow();
      const controller = new realm.AbortController();
      const timer = realm.setTimeout(() => controller.abort(), 20000);
      const t0 = Date.now();
      try {
        const meta = ReteroCore.getProviderMeta(provider.value);
        const testCfg = {
          provider: meta.id,
          base: base.value.trim() || meta.defaultBase || "",
          model: meta.auth === "key_model" ? model.value.trim() : "",
          appId: meta.auth === "appid_secret" ? appId.value.trim() : "",
          legacyCredentialOrigins: old.legacyCredentialOrigins || {}
        };
        const out = await this.performTranslation(
          "Single-cell analysis reveals distinct cellular states.",
          "",
          controller,
          realm,
          testCfg,
          api.value.trim() || null
        );
        testResult.textContent = `连接正常（${Date.now() - t0}ms）：${out}`;
      } catch (err) {
        testResult.className = "rt-test-result rt-error";
        testResult.textContent = "测试失败：" + err.message;
      } finally {
        realm.clearTimeout(timer);
        testBtn.disabled = false;
      }
    });

    const spacer = this.el("span", "", actions, "rt-bar-spacer");
    void spacer;
    const cancel = this.el("button", "取消", actions, "rt-btn-ghost");
    cancel.type = "button";
    cancel.addEventListener("click", () => dialog.close());
    const save = this.el("button", "保存设置", actions, "rt-btn-primary");
    save.type = "submit";

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      error.textContent = "";
      try {
        const meta = ReteroCore.getProviderMeta(provider.value);
        const cleanBase = base.value.trim();
        const cleanModel = model.value.trim();
        const cleanAppId = appId.value.trim();

        if (cleanBase) ReteroCore.validateHttpsUrl(cleanBase);
        if (meta.auth === "appid_secret" && !cleanAppId) throw new Error("请填写应用 ID。");
        if (meta.auth === "key_model") {
          if (!cleanBase && !meta.defaultBase) throw new Error("请填写接口 Base URL。");
          if (!cleanModel) throw new Error("请填写模型名称。");
        }
        if (meta.auth !== "none" && api.value.trim()) {
          await this.setSecret(meta.id, cleanBase || meta.defaultBase || "", api.value.trim());
        }

        const resolvedBase = cleanBase || meta.defaultBase || "";
        const resolvedModel = meta.auth === "key_model" ? cleanModel : "";
        const resolvedAppId = meta.auth === "appid_secret" ? cleanAppId : "";
        const nextProviders = ReteroCore.mergeProviderDrafts(old.providers, drafts, meta.id, {
          base: resolvedBase,
          model: resolvedModel,
          appId: resolvedAppId
        });

        Zotero.Prefs.set(
          "retero.settings",
          JSON.stringify({
            provider: meta.id,
            base: resolvedBase,
            model: resolvedModel,
            appId: resolvedAppId,
            legacyCredentialOrigins: old.legacyCredentialOrigins || {},
            providers: nextProviders
          }),
          true
        );
        this.invalidateConfigCache();
        if (this.engineSelect) this.engineSelect.value = meta.id;
        dialog.close();
        this.refreshTranslationsView();
        this.setStatus(`引擎：${meta.shortName}`);
      } catch (err) {
        error.textContent = err.message;
      }
    });

    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
  }

  help() {
    for (const d of this.root.querySelectorAll("dialog.rt-dialog")) d.remove();
    const dialog = this.el("dialog", "", this.root, "rt-dialog");
    this.el("h2", "Folio 使用说明", dialog);

    const sections = [
      ["1. 双栏阅读与 PDF 覆盖译文双模式", [
        "「双栏」模式：左栏为合并跨栏/跨页断句、过滤无关标题与图注后的极简双语正文；可一键切换「双语 / 仅译 / 仅英」与字号。",
        "「PDF 译文」模式：左栏为全文档连续滚动的原版式 PDF 覆盖译文（按栏位独立覆盖不串栏，点击段落可翻译或切回看原文，支持「译本页」），右栏同步展示原版 PDF。"
      ]],
      ["2. 右栏原生可滚动 PDF 与跨页寻图", [
        "左栏滚动或点击引用 Figure / Table 的段落时，右栏原生 PDF 自动跳转到真正的图片所在页（即使图片与图注分处上下页也能自动识别，并提供「看图注 / 看图片」一键切换）。",
        "随时可在右栏自由上下滚动阅读 PDF 原文、调整缩放或点击「定位本段」。"
      ]],
      ["3. 9 种翻译引擎与快捷切换", [
        "顶部工具栏可直接一键切换已配置的翻译引擎，各引擎的接口地址与模型独立记忆、互不覆盖。",
        "OpenAI 兼容接口内置硅基流动、通义千问、智谱 GLM、Kimi 与本地 Ollama（localhost 免密）快捷预设，设置内支持一键测试连接。"
      ]],
      ["4. 联网与计费（9 种翻译服务）", [
        "MyMemory（免费免密）：请求 api.mymemory.translated.net，免费（匿名约每日 5,000 字符、单次最多 500 字节，按公网 IP 共享额度）。",
        "Google 翻译（非官方免费）：请求 translate.googleapis.com，免费（非官方公开接口，高频请求可能受限）。",
        "百度翻译开放平台：请求 fanyi-api.baidu.com，需 APP ID + 密钥；个人标准版有每月免费字符额度，超出按字符计费。",
        "有道智云文本翻译：请求 openapi.youdao.com，需应用 ID + 密钥；新账户通常含体验金，按字符计费。",
        "DeepL API：:fx 密钥请求 api-free.deepl.com，正式密钥请求 api.deepl.com；Free 版有每月免费字符额度，Pro 版按字符计费。",
        "DeepSeek：请求 api.deepseek.com（或自定义地址），需 API Key，按 token 计费。",
        "OpenAI 及兼容接口：默认请求 api.openai.com，或用户填写的硅基流动 / 通义千问 / 智谱 / Kimi / 本地 localhost Ollama；除本地模型外通常按 token 计费。",
        "Google Gemini：请求 generativelanguage.googleapis.com，需 API Key，按 Google AI 规则计费。",
        "Anthropic Claude：请求 api.anthropic.com，需 API Key，按 token 计费。",
        "本地处理说明：PDF 解析、渲染与寻图均在本地完成，不会上传整份 PDF；仅发送待译文本（大模型附带相邻段落语境）。"
      ]]
    ];

    for (const [title, items] of sections) {
      this.el("h3", title, dialog);
      const ul = this.el("ul", "", dialog);
      for (const item of items) this.el("li", item, ul);
    }

    const actions = this.el("div", "", dialog, "rt-dialog-actions");
    const closeBtn = this.el("button", "知道了", actions, "rt-btn-primary");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
  }

  destroy() {
    this.cancelled = true;
    this.stop = true;
    this.win?.clearTimeout?.(this._scrollFigTimer);
    if (this._onUnload) {
      this.reader?._iframeWindow?.removeEventListener?.("unload", this._onUnload);
      this._onUnload = null;
    }
    this.abortAllRequests();
    this.flushSave();
    this.clearPDFOverlays();
    const pdoc = this.pdfWindow?.document;
    pdoc?.getElementById("rt-pdf-overlay-style")?.remove();
    const bus = this.pdfWindow?.PDFViewerApplication?.eventBus;
    if (bus && this.pdfOverlayHandler && typeof bus.off === "function") {
      bus.off("pagechanging", this.pdfOverlayHandler);
    }
    this.observer?.disconnect();
    this.layoutObserver?.disconnect();
    this.doc?.body?.classList?.remove("retero-open", "retero-open-pdf");
    for (const key of ["--rt-pdf-left", "--rt-pdf-top"]) this.doc?.body?.style?.removeProperty(key);
    this.root?.remove();
    this.style?.remove();
  }
}
