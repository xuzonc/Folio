// Loaded only into an isolated test profile, never included in the release XPI.
(async () => {
  const Z = ReteroScope.Zotero, S = ReteroScope.Services;
  const testRootPath = typeof testRoot === "string" ? testRoot : "/tmp/retero-integration";
  const results = { version: Z.version, checks: [], errors: [] };
  const check = (name, value) => {
    results.checks.push({ name, pass: !!value });
    if (!value) throw new Error(name);
  };
  const wait = async (fn) => {
    for (let i = 0; i < 200; i++) {
      const result = fn();
      if (result) return result;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("Timeout " + fn);
  };
  try {
    await Z.uiReadyPromise;
    const win = Z.getMainWindow();
    check("CSS loads as text", typeof ReteroScope.Retero.css === "string");
    ReteroScope.Retero.addMenu(win);
    check("Tools menu registered", win.document.getElementById("retero-tools-menu"));

    const item = await Z.Attachments.importFromFile({ file: testRootPath + "/fixture.pdf" });
    const reader = await Z.Reader.open(item.id);
    const button = await wait(() => reader._iframeWindow?.document.querySelector("[data-retero-button]"));
    const originalIframe = reader._internalReader._primaryView._iframe;
    const originalParent = originalIframe.parentNode;
    check("PDF toolbar button exists", button);
    button.click();

    const view = await wait(() => {
      const v = ReteroScope.Retero.views.get(reader);
      return v?.ready && v;
    });
    check("Button opens bilingual view", !view.root.hidden);
    check("Native SDT parser active", view.parseSource === "zotero-native-reading-mode");
    check("Paragraph text preserved", view.paragraphs.some((p) => p.text.includes("Figure 1C")));
    check("No cluttered per-paragraph prompt text", !view.article.textContent.includes("点击本段，再选择"));
    check("Original PDF iframe reused without moving", originalIframe === reader._internalReader._primaryView._iframe && originalParent === originalIframe.parentNode);

    // Display mode switching (bilingual / zh / en)
    view.setDisplayMode("en");
    check("Display mode switches to English-only", view.root.dataset.mode === "en");
    view.setDisplayMode("bilingual");
    check("Display mode switches back to bilingual", view.root.dataset.mode === "bilingual");

    // In-PDF overlay translation mode toggle (Left: translated PDF overlay via native renderer, Right: original PDF)
    view.setViewMode("pdf-overlay");
    check("PDF overlay translation mode shows left translated PDF and right original PDF",
      view.viewMode === "pdf-overlay" && !view.pdfTransPane.hidden && view.rightMode === "pdf" && view.doc.body.classList.contains("retero-open-pdf"));
    await wait(() => view.pdfTransPane.querySelector("img.rt-pdf-trans-img")?.complete);
    check("PDF overlay left page renders cleanly via native renderer",
      view.pdfTransPane.querySelector("img.rt-pdf-trans-img")?.naturalWidth > 0);
    view.setViewMode("split");
    check("Switching back to split mode restores dual pane", view.viewMode === "split" && view.pdfTransPane.hidden && !view.stream.hidden);

    // Right pane defaults to native scrollable original PDF with figure page auto-jump
    check("Right pane defaults to native scrollable PDF", view.rightMode === "pdf" && view.doc.body.classList.contains("retero-open-pdf"));
    const nativeSplit = view.doc.getElementById("split-view");
    await wait(() => Math.abs(nativeSplit.getBoundingClientRect().left - view.pdfFrame.getBoundingClientRect().left) < 2);
    check("Native PDF viewport aligned with right pane", Math.abs(nativeSplit.getBoundingClientRect().left - view.pdfFrame.getBoundingClientRect().left) < 2);
    await wait(() => view.pdfViewer.getPageView(0)?.canvas?.width > 0);
    check("Original PDF page canvas renders", view.pdfViewer.getPageView(0).canvas.width > 0);
    const hitRect = view.pdfFrame.getBoundingClientRect();
    const hit = view.doc.elementFromPoint(hitRect.left + 30, hitRect.top + 60);
    check("PDF receives pointer hit testing through overlay", hit?.isSameNode(originalIframe));

    // Divider drag and keyboard resize
    const dividerRect = view.divider.getBoundingClientRect(), gridRect = view.grid.getBoundingClientRect();
    const mouse = view.win.windowUtils || view.win.QueryInterface(Ci.nsIInterfaceRequestor).getInterface(Ci.nsIDOMWindowUtils);
    mouse.sendMouseEvent("mousedown", dividerRect.left + 3, dividerRect.top + 40, 0, 1, 0);
    mouse.sendMouseEvent("mousemove", gridRect.left + gridRect.width * 0.6, dividerRect.top + 40, 0, 0, 0);
    mouse.sendMouseEvent("mouseup", gridRect.left + gridRect.width * 0.6, dividerRect.top + 40, 0, 1, 0);
    await wait(() => Math.abs(view.appearance.splitRatio - 60) < 2);
    check("Native mouse drag adjusts divider ratio", Math.abs(view.appearance.splitRatio - 60) < 2);
    view.setSplitRatio(55);

    view.fontSelect.value = "22";
    view.fontSelect.dispatchEvent(new view.win.Event("change", { bubbles: true }));
    check("Font selector changes rendered English size", view.win.getComputedStyle(view.nodes.values().next().value.node.querySelector(".rt-en")).fontSize === "22px");
    const appearance = JSON.parse(Z.Prefs.get("retero.appearance", true));
    check("Font and split preferences persist", appearance.fontSize === 22 && appearance.splitRatio === 55);

    const bar = view.root.querySelector(".rt-bar").getBoundingClientRect();
    check("Compact toolbar height at 1000px viewport", bar.height <= 46);
    check("Top-bar quick engine switcher present", view.engineSelect && view.engineSelect.options.length === 9);

    // Settings dialog: 9 providers
    view.settings();
    check("Settings dialog opens", view.root.querySelector("dialog[open]")?.open);
    check("All 9 translation providers present", view.root.querySelectorAll("dialog[open] optgroup option").length === 9);
    const dialog = view.root.querySelector("dialog[open]");
    const [provider, preset] = dialog.querySelectorAll("select");
    provider.value = "openai";
    provider.dispatchEvent(new view.win.Event("change"));
    check("OpenAI presets shown on provider switch", !preset.parentElement.hidden);
    preset.value = [...preset.options].find((o) => o.textContent === "本地 Ollama").value;
    preset.dispatchEvent(new view.win.Event("change"));
    check("Local preset fills endpoint", dialog.querySelector('input[type="url"]').value === "http://localhost:11434/v1");
    provider.value = "mymemory";
    provider.dispatchEvent(new view.win.Event("change"));
    provider.value = "openai";
    provider.dispatchEvent(new view.win.Event("change"));
    check("Provider switch restores edited endpoint", dialog.querySelector('input[type="url"]').value === "http://localhost:11434/v1");
    view.root.querySelector("dialog[open]").close();
    await wait(() => !view.root.querySelector("dialog"));

    // Help dialog (includes network & billing section)
    view.help();
    const helpDialog = view.root.querySelector("dialog[open]");
    check("Help user-guide dialog opens", helpDialog?.open);
    check("Help dialog includes network and billing section", helpDialog.textContent.includes("联网与计费") && helpDialog.textContent.includes("api.mymemory.translated.net"));
    helpDialog.close();
    await wait(() => !view.root.querySelector("dialog"));

    // Real/long academic paper check
    const paper = await Z.Attachments.importFromFile({ file: testRootPath + "/article.pdf" });
    const paperReader = await Z.Reader.open(paper.id);
    await wait(() => paperReader._internalReader?._primaryView);
    await ReteroScope.Retero.open(paperReader);
    const paperView = ReteroScope.Retero.views.get(paperReader);
    paperView.observer.disconnect();

    const bodyBlocks = paperView.paragraphs.filter((p) => p.type === "paragraph" && !p.isReference);
    check("Long paper extracts substantial body paragraphs", bodyBlocks.length >= 10);
    check("Long paper extracts paired figures or tables", paperView.figures.length >= 1);
    check("Displayed body text agrees with translation source for merged paragraphs",
      bodyBlocks.filter((p) => p.parts.length > 1).every((p) =>
        paperView.nodes.get(p.id).node.querySelector(".rt-en").textContent.trim().replace(/ +/g, " ") === p.text
      ));
    const namedFigures = paperView.figures.filter((fig) => /^fig:\d+$/.test(fig.key));
    if (expectedFigures) check("All expected numbered figures are identified", namedFigures.length === expectedFigures);
    const renderedFigures = [];
    for (const fig of paperView.figures.filter((figure) => !figure.key.startsWith("raw:"))) {
      const fullPage = await paperView.renderFullPageViaPDFJS(fig.pageIndex);
      const images = fullPage?.url ? [fullPage] : [];
      renderedFigures.push({ key: fig.key, page: fig.pageIndex + 1, captionPage: fig.captionPageIndex + 1 || undefined, estimated: fig.estimated, images: images.length });
    }
    results.figures = renderedFigures;
    check("Every identified numbered figure and table has a nonblank crop",
      renderedFigures.filter(({ key }) => /^(fig|table):\d+$/.test(key)).every(({ images }) => images > 0));
    if (paperView.figures.length) {
      await paperView.showFigure(paperView.figures[0].key, true);
      check("Figure selector updates active figure", paperView.activeFigure?.key === paperView.figures[0].key);
      check("Caption translate button exists in right toolbar", !!paperView.captionBtn);
      if (paperView.figures[0].caption) {
        paperView.captionPopover.hidden = false;
        paperView.renderCaptionPopoverContent(paperView.figures[0]);
        check("Caption popover displays figure caption", !paperView.captionPopover.hidden && paperView.captionEnEl.textContent.includes(paperView.figures[0].caption.slice(0, 20)));
        paperView.captionPopover.hidden = true;
      }
    }

    // Test paragraph-to-figure auto matching
    const refPara = paperView.paragraphs.find((p) => p.visualRefs?.length);
    if (refPara) {
      paperView.activate(refPara, true);
      await wait(() => paperView.activeFigure?.key === refPara.visualRefs[0]);
      check("Activating paragraph auto-matches right pane figure", paperView.activeFigure?.key === refPara.visualRefs[0]);
    }

    if (capture) {
      try {
        const canvas = paperView.doc.createElement("canvas");
        canvas.width = paperView.win.innerWidth;
        canvas.height = paperView.win.innerHeight;
        const ctx = canvas.getContext("2d");
        ctx.drawWindow(paperView.win, 0, 0, canvas.width, canvas.height, "#fff");
        const data = canvas.toDataURL("image/png").split(",")[1];
        await Z.File.putContentsAsync(testRootPath + "/reader-preview.b64", data);
        results.capture = "reader-preview.png";
      } catch (err) {
        results.captureError = String(err);
      }
    }

    // Check PDF switching and independent scroll on long paper
    paperView.setRightMode("pdf");
    const scroll = paperView.pdfWindow.document.getElementById("viewerContainer");
    await wait(() => scroll.scrollHeight > scroll.clientHeight + 200);
    const articleScroll = paperView.article.scrollTop;
    scroll.scrollTop = 300;
    await wait(() => scroll.scrollTop > 0);
    check("Right PDF scrolls independently of left text", paperView.article.scrollTop === articleScroll && scroll.scrollTop > 0);
    check("Appearance restored in another document", paperView.appearance.fontSize === 22 && paperView.appearance.splitRatio === 55);

    results.realPaper = {
      pages: paperView.pdf.numPages,
      bodyParagraphs: bodyBlocks.length,
      figuresExtracted: paperView.figures.length,
      mergedParagraphs: bodyBlocks.filter((p) => p.parts.length > 1).length,
      parser: paperView.parseSource
    };
    results.layout = {
      toolbarHeight: bar.height,
      leftWidth: paperView.article.getBoundingClientRect().width,
      rightWidth: paperView.aside.getBoundingClientRect().width
    };

    paperReader.close();
    await wait(() => !ReteroScope.Retero.views.has(paperReader));
    check("Closing paper tab destroys its view", paperView.cancelled && ReteroScope.Retero.views.size === 1);

    reader.close();
    await wait(() => ReteroScope.Retero.views.size === 0);
    check("Closing all reader tabs clears Retero.views to 0", ReteroScope.Retero.views.size === 0);

    ReteroScope.Retero.shutdown();
    check("Shutdown removes plugin toolbar buttons", ReteroScope.Retero.buttons.size === 0);
    check("Shutdown removes menu", !win.document.getElementById("retero-tools-menu"));
    const layoutRestored = Cu.isDeadWrapper(paperView.doc) || (!paperView.doc.body.classList.contains("retero-open") && !paperView.doc.body.classList.contains("retero-open-pdf"));
    check("Shutdown restores original PDF layout", layoutRestored);
    results.pass = true;
  } catch (e) {
    results.pass = false;
    results.errors.push({ message: String(e), stack: e.stack });
  }
  await Z.File.putContentsAsync(testRootPath + "/result.json", JSON.stringify(results, null, 2));
  S.startup.quit(2);
})();
