/* global Services, ChromeUtils */
var ReteroScope;

async function startup(data) {
  const { Zotero } = ChromeUtils.importESModule("chrome://zotero/content/zotero.mjs");
  await Zotero.initializationPromise;
  const mainWin = typeof Zotero.getMainWindow === "function" ? Zotero.getMainWindow() : null;
  ReteroScope = {
    Zotero,
    Services,
    ChromeUtils,
    Cu: Components.utils,
    URL,
    URLSearchParams: typeof URLSearchParams !== "undefined" ? URLSearchParams : mainWin?.URLSearchParams,
    TextEncoder,
    crypto: mainWin?.crypto || globalThis.crypto,
    rootURI: typeof data.rootURI === "string" ? data.rootURI : data.rootURI.spec
  };
  Services.scriptloader.loadSubScript(ReteroScope.rootURI + "content/core.js", ReteroScope);
  Services.scriptloader.loadSubScript(ReteroScope.rootURI + "content/plugin.js", ReteroScope);
  await ReteroScope.Retero.startup();
}

function shutdown() {
  ReteroScope?.Retero?.shutdown();
  ReteroScope = null;
}
function install() {}
function uninstall() {}

function onMainWindowLoad({ window }) { ReteroScope?.Retero?.addMenu(window); }
function onMainWindowUnload({ window }) {
  window.document.getElementById("retero-tools-menu")?.remove();
  ReteroScope?.Retero?.onMainWindowUnload?.(window);
}
