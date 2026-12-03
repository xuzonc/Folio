# 项目记忆

## 当前交接状态（2026-12-04，0.7.0）

- **目标与安装包**：Folio（原名知译 · PaperLoom），面向 Zotero 10.0.9。当前正式发布包为 `dist/retero-0.7.0.xpi`（SHA-256: `417209dc5856748286aa500111cad1ade32187c3b2b01cb49165c964c556f06c`），正式源码为 `manifest.json`、`bootstrap.js` 和 `content/`。插件 ID 为 `retero@local.reader`，设置键为 `retero.settings`，缓存目录为 `retero`（`translations` 与 `figures` 缓存结构保持兼容）。
- **核心架构与功能（T1–T6 完成）**：
  - **双模式阅读**：`双栏` 模式（左栏去噪/合段极简正文、`双语 | 仅译 | 仅英`、12–28px 字号；右栏原位复用 Zotero 原生可滚动 PDF，引用段落点击/滚动 220ms 防抖自动跳页、`‹ / 下拉 / ›` 切图、跨页 `看图注 / 看图片` 切换、右栏工具栏「译图注」轻量弹层显示英文图注与中文译文并复用缓存）与 `PDF 译文` 模式（全文档连续垂直滚动原版式覆盖译文，按栏独立覆盖不串栏，「译本页」/点击覆盖框切换原文与译文）。
  - **SDT 与 Provider 抽象（T2 / T5）**：`content/core.js` 中的 `extractDocumentFromSDT` 拆分为 `collectTopBlocks`、`detectMarginHeaders`、`pairVisualsAndCaptions`、`absorbCaptionContinuations`、`buildReadingItems`；9 种翻译服务抽取为纯函数 `buildProviderRequests` / `parseProviderResponse`，统一 `credentialScope`；清理 13 个无用 CSS 类与历史图表裁剪死代码，保留 `cropStore` 透传读写。
  - **健壮性与性能（T3 / T4）**：关闭阅读标签通过 `Zotero.Notifier` / `unload` 释放 `view` 并清空 `Retero.views`，`shutdown()` 增加 `Cu.isDeadWrapper` 防护；批量翻译支持单段容错、鉴权/额度/连续 3 段失败中止、429/5xx 指数退避与 `Retry-After`、`Set<AbortController>` 停止；配置/译文 key 记忆化、按页段落索引与增量覆盖层刷新、`save()` 1.5s 防抖 + 结束/销毁/卸载立即落盘、`renderedPages` 8 页 LRU 与离屏图片释放、`IntersectionObserver` 可见页追踪。
  - **说明与构建校验（T1 / T3 / T6）**：`README.md` 与插件内 `help()` 均完整说明 9 种服务联网域名与计费规则；`scripts/build.py` 强制断言 `README.md` 标题版本与 `manifest.json` 一致。
- **验证状态**：
  - 语法检查（`node --check` 检查 4 个 JS 文件）通过；9 组 Node 单测全部通过（模拟环境，未联网）。
  - 打包与校验（`scripts/build.py` + `tests/package.test.py`）通过。
  - 真实 Zotero 10.0.9 隔离无头集成测试（合成 PDF `tests/fixtures/academic-paper-fixture.pdf`）**45/45** 检查全部通过（exit code 0），报告见 `tests/reports/zotero-10.0.9-v0.7.0.json`；并已完成截图 `reader-preview.png` 人工视觉核对（顶栏单行 40px、`双栏` 暖纸色左栏与右栏原生 PDF/图注按钮排版正常）。
- **已知边界**：翻译服务在单测与集成测试中均以模拟响应验证，未发起真实外部网络翻译请求；0.7.0 尚未用外部 14 页公开论文复测（历史基线为 `tests/reports/zotero-10.0.9-v0.5.0-public.json`）；扫描件需先 OCR；用户正式文献库与正式配置未用于本轮测试。
- **复现与接手**：先读 `AGENTS.md`、`README.md` 和本节，再按 `README.md` 第五节运行语法检查、Node 单测、包校验与隔离 Zotero 集成测试。

## 2026-11-27：需求与可行性初步确认

- 目标：开发 Zotero 文献翻译插件。用户消息中的 rotero 暂按 Zotero 理解。
- 布局：左右两栏，左侧上下分别显示英文原文和中文译文，右侧显示当前段落引用的论文 Figure。
- 翻译服务：支持用户配置 DeepSeek 或 OpenAI API。
- 建议方案（尚未获用户选定）：从 Zotero 阅读器入口打开专用阅读视图，按段落对应原文与译文；通过正文图号引用关联原始图像，支持多图切换和人工修正。
- 关键限制：PDF 的段落顺序、完整 Figure 区域和图注需进行版面解析；扫描件需 OCR；不能承诺任意 PDF 的自动关联准确率。
- 已核查 Zotero 官方开发文档：提供阅读器工具栏、选区菜单等扩展事件；完整三区域布局仍需开发及目标版本实测。官方文档：https://www.zotero.org/support/dev/zotero_7_for_developers
- 当前目录原为空，尚未创建插件代码或安装包，尚未进行 Zotero 运行验证。
- 下一步：确认目标 Zotero 版本，以及英文原文优先保留 PDF 版式还是重排段落，再实施最小可用版本。

## 2026-11-27：用户确认的需求修订（覆盖前述布局建议）

- 目标版本已确认：Zotero 10.0.9；本机应用 Info.plist 也验证为 10.0.9。
- 左侧取消上下分栏，改为 PDF 解析后的连续沉浸式双语正文，英文段落后紧跟中文译文。优先集成到原阅读器内。
- 右侧以整张 Figure 为关联单位：Figure 1A、1C、1D 均关联完整 Figure 1，不识别、裁剪或高亮子面板。引用多张主图时支持切换。
- PDF 中完整 Figure 的边界仍需解析；不要将 PDF 内部单个图片对象或整页预览声称为已提取的完整 Figure。
- 已创建 manifest.json、bootstrap.js 和 content/core.js 初始代码；尚无完整阅读 UI、可安装发行包或运行验证，不能作为可用插件交付。
- 下一步：完成原阅读器内的沉浸式视图、翻译设置及整图提取与关联，再在隔离环境验证 Zotero 10.0.9。

## 2026-11-27：第一版实现与最终布局确认

- 用户短暂提出右侧原始 PDF 滚动方案，随后撤回；当前最终需求仍为左侧沉浸式双语正文、右侧对应完整 Figure。已移除右侧原始 PDF 的布局代码。
- 已实现阅读器工具栏入口、段落中英显示、DeepSeek/OpenAI Chat Completions 设置、登录管理器密钥存储、段落/全文翻译、停止、缓存、图号主图归并、图注页定位、整图框选与手动添加。
- 重要未完成边界：尚无可靠自动整图边界提取。第一版先定位图注页，首次需用户框选完整 Figure，后续自动关联复用。不可宣传为已完成全自动提图。
- 可供试装的实验包：dist/retero-0.1.0.xpi；安装、使用及限制详见 README.md。
- 已通过 JavaScript 语法检查，tests/core.test.cjs 和 tests/translation.test.cjs，以及 XPI 文件列表和归档完整性检查。
- 尚未完成真实 Zotero 安装运行、视觉核对和真实 API 调用验证。下一步应验证加载与版面，再改进自动整图提取。

## 2026-11-27：安装兼容性修复 0.1.1

- 用户报告 0.1.0 安装提示版本无法兼容。
- 直接检查本机 Zotero 10.0.9 的平台 omni.ja 中 modules/Extension.sys.mjs，确认插件必须提供 applications.zotero.id、update_url、strict_max_version。旧包遗漏 update_url，加载器会记录 manifestError 并将扩展判定为 invalid；这是已证实的打包缺陷，尚无用户错误日志证明它是唯一问题。
- 修复包 dist/retero-0.1.1.xpi，兼容范围仍为 10.0.9–10.*。update_url 使用 HTTPS 保留域名 updates.invalid 占位，不存在更新服务器，当前仅支持手动更新。
- 新增 tests/package.test.py；安装声明、HTTPS 更新安全条件、XPI 内容一致性和本机加载器要求核对通过，既有逻辑测试及 JS 语法检查通过。
- 尚未完成 Zotero 真实安装验证，不应声称已确认能安装或能运行。

## 2026-11-27：启动入口修复 0.1.2

- 用户报告安装后未出现“双语阅读”。只读检查当前配置的 extensions.json 确认 0.1.1 active=true，未被禁用；读取当前阅读器 UI 也确认按钮缺失。
- 本机 xpcom/plugins.js 明确将 rootURI 作为 addon.getResourceURI().spec 字符串传给 bootstrap。旧代码错误读取 data.rootURI.spec，导致脚本路径无效。0.1.2 已修复为兼容字符串及 URI 对象，同时去除启动时对主窗口 URL 的依赖。
- 新增“工具 → Retero 双语阅读”菜单及主窗口加载/卸载生命周期入口；保留 PDF 阅读器工具栏按钮。
- 新增 tests/bootstrap.test.cjs，使用真实字符串参数形状验证脚本路径、startup 和窗口回调。启动回归、既有逻辑、模拟 API、归档和语法检查全部通过。
- 输出 dist/retero-0.1.2.xpi。尚未将新包安装进用户配置，不能声称已验证实际按钮出现。CUA 能读取当前 UI，但菜单点击遭 AXError.invalidUIElement，截图不可用。

## 2026-11-27：真实第一轮测试通过，0.1.3

- 用户要求直接验证至首轮通过。用本机 Zotero 10.0.9、/tmp 独立 profile/data、合成 PDF 执行真实 headless 集成测试，不修改正式库，不调用付费 API。
- 复现启动异常：getContentsAsync(jar:...) 经 HTTP 路径抛 nsIURI.username 错误，阻断菜单/按钮注册。改为 getResourceAsync。
- 继续复现 PDF 跨窗口 Xray 包装隐藏方法与“Permission denied to pass object to privileged code”。已通过 waiveXrays、参数 cloneInto 及文本 JSON 转本地数据解决。
- 最终 0.1.3 通过 18/18 检查：真实按钮点击、菜单、段落、主图关联、渲染、设置、裁剪坐标保存及恢复渲染、布局、返回与卸载。测试实例正常退出。测试包核心文件与发行包逐字节一致。
- 输出 dist/retero-0.1.3.xpi；tests/ROUND1.md 和 tests/reports/zotero-10.0.9-round1.json 保留结果与 SHA-256。
- 测试范围限制：headless DOM 尺寸检查，非人工视觉；裁剪拖动尚未完整鼠标验证；真实 API 和用户正式配置插件共存未验证。仍不具备全自动整图边界提取。

## 2026-11-27：0.2.0 四项需求实施

- 用户指出段落解析差，要求内置阅读器或更准确解析、免费选项、改名以及强制交接规则。已新建 `AGENTS.md` 明确每轮更新项目记忆，并增加顶部当前状态供其他AI直接接手。
- `content/plugin.js` 主流程改为直接读取 Zotero 原生 Reading Mode 的语义块，不再重新按行或坐标猜段。安全复制正文语义，保留上下标、斜体等；原生图块以 PDF 区域显示。原生模式不可用时失败提示，不静默降级。
- `content/core.js` 增加按 UTF-8 字节拆分和实体解码；`plugin.js` 增加无需 Key 的 MyMemory 服务、免费额度说明与限额错误处理，保留付费服务及设置。服务缓存版本升级，避免复用旧拼段译文。
- `manifest.json` 显示名改为知译 · PaperLoom，版本0.2.0；稳定ID与数据位置不改。
- 新增 `tests/free-translation.test.cjs` 与可复现的 `tests/run_zotero_integration.py`；合成PDF与真实14页公开论文在全新临时配置验证，24/24通过。真实论文73个正文段落与原生逐一相同。说明范围是“与内置一致”，非独立人工校验准确率。
- 免费接口使用人工句子通过 HTTPS 实测成功，不发送用户文献。Python 系统证书路径首试失败，随后系统 curl 使用正常证书验证成功，没有关闭证书验证。
- 交付 `dist/retero-0.2.0.xpi`。README重写为当前使用说明，ROUND2与JSON记录测试边界、源码一致性与包SHA-256；旧报告保留作为历史。

## 2026-11-27：0.3.0 右侧原始PDF与阅读控制

- 用户明确覆盖旧提图需求：右侧原PDF可缩放，左侧字号、左右比例拖动及紧凑工具栏。同步更新 `AGENTS.md` 当前产品约束。
- `content/plugin.js` 移除提图关联/框选UI，复用原PDF iframe原位显示，左侧结构化解析保持。新增字号与比例偏好、拖动/键盘分隔线、PDF缩放按钮/百分比/适宽与当前段页面定位。`reader.css` 重写为紧凑布局与原生PDF透传布局，关闭/卸载恢复原生样式。
- 版本0.3.0，输出 `dist/retero-0.3.0.xpi`；旧Figure缓存保留，不主动删除用户旧工作。README更新为当前使用说明。
- `tests/integration-harness.js` 更新当前验收，`run_zotero_integration.py` 仅在测试环境注入Ci供原生鼠标事件使用。真实Zotero独立配置39/39通过，含鼠标拖动分栏和原PDF hit-test。首次命中比较受Xray包装影响，改用DOM isSameNode确认同节点；测试接口通过nsIInterfaceRequestor获得windowUtils，不改运行功能。
- 真实14页公开论文仍73段与原生逐一匹配。测试记录 `tests/ROUND3.md`、`tests/reports/zotero-10.0.9-v0.3.0.json`。四项Node测试、语法、包检查通过。无正式库写入、外部翻译调用或人工视觉检查。

## 2026-11-27：0.4.0 多翻译器、极简沉浸阅读与段落联动图表缩放

- **用户需求**：新增多种翻译器 API（Google 免费、百度、有道、DeepL、Gemini、Claude）；全面视觉优化及左栏极简沉浸排版；改进左栏基于内置阅读器的解析体验；右栏实现与左栏段落自动对应的图表展示与缩放查看（保留一键切回原 PDF）；补充使用说明。
- **主要修改文件**：
  - `content/core.js`：新增 9 种翻译服务元数据、端点校验、请求体与响应解析、纯 JS MD5 与 WebCrypto SHA-256 签名；新增 `visualReferences`、`captionMeta`、`shouldMergeParagraphs` 与 `extractDocumentFromSDT`（自动配对 Figure/Table 与图注、合并多子图区域、抽离图表至右栏、折叠参考文献、合并跨图表断句）。
  - `content/plugin.js` & `content/reader.css` & `bootstrap.js`：重构极简阅读 UI（移除逐段占位提示，新增悬浮译按钮与「双语/仅译/仅英」切换、居中学术排版）；右栏默认「对应图表」高清裁剪渲染、按钮/`Ctrl+滚轮`/双击缩放、拖拽平移、图注翻译及「原始 PDF」一键切换；新增内置「说明」使用指南弹窗与 9 服务动态配置表单。
  - `manifest.json`：版本升至 `0.4.0`；同步更新 `AGENTS.md` 当前产品约束、`README.md` 使用说明。
  - `tests/providers-and-sdt.test.cjs`、`scripts/make_test_paper.py`、`tests/fixtures/academic-paper-fixture.pdf`、`tests/integration-harness.js`、`tests/ROUND4.md`。
- **测试命令与结果**：
  - `node --check` + 5 项 Node 单测 + `scripts/build.py` + `tests/package.test.py` 全部通过，生成 `dist/retero-0.4.0.xpi`。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时库执行真实 Zotero 10.0.9 无头验证，**34/34 检查通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.4.0.json`。
- **未验证项**：人工桌面视觉检查、外部真实 API 网络实调、用户真实复杂期刊库本地验证。


## 2026-12-02：接续 Carbon 的 0.5.0 开发

- 接手时 Carbon 已改 `manifest.json` 及 `content/core.js`。阅读器界面、翻译设置和裁剪仍主要使用 0.4.0 的路径。
- 完成 `content/core.js`、`content/plugin.js`、`content/reader.css`，同步升级 README 和项目规则。跨栏、跨页、反向续段链、断词、标题保留、错栏图表和来源相关密钥隔离加入现有回归测试。
- 真实 14 页公开双栏样例为期刊原版 PDF，DOI `10.1038/s41420-025-02619-1`。初测 Fig. 4、6、7 被上一页的面板文字或误标图注抢占。编号优先后分别裁剪第 5、8、10 页真实图块，保留第 6、9、11 页的编号图注。合成文档的 2 张图与 1 张表裁剪正常。
- 复现命令见 README。两份隔离报告记录软件版本、通过项、图页、图注页、裁剪数和包哈希。最终 XPI SHA-256 为 `5b1e5c4ed05a59943d4174efc412314b7f7b27ba66b691804cca7f32339d7045`。没有发起外部翻译请求。公开 PDF 未纳入代码或安装包。


## 2026-12-03：0.5.0 解析重构、高精度图表裁剪、引擎快切与极简黑白美学

- **用户需求**：解决 PDF 跨页与跨栏仍断开的问题并去除正文无关的 TITLE；修复部分图表（尤其纯矢量图与多子图）解析不出来的问题；优化翻译引擎与选择体验；重构前端审美，要求简洁不花哨。
- **主要修改文件与原因**：
  - `content/core.js`：重构 `extractDocumentFromSDT`、`shouldMergeParagraphs`、`isIrrelevantTitleOrNoise`、`solveVisualRegionForCaption` 与 `normalizeSettings`/`switchProviderSettings`；过滤 `auxiliary` 标题、`note` 脚注、跨页重复页眉、横幅标题（`TITLE`/`RESEARCH ARTICLE`/`OPEN ACCESS` 等）与前言作者机构；支持几何跨栏/跨页合段、罗马数字表格与纯矢量图障碍物边界求解；新增多引擎配置记忆与译文清洗。
  - `content/plugin.js`：新增高分 PDF.js 渲染与白边像素自动裁剪（`renderCropViaPDFJS` / `trimCanvasInkBounds`）及空白区自动回退 `altCrops`；修复单图 `适应` 模式同时约束宽高；顶部工具栏新增分组引擎快捷切换，设置弹窗新增 OpenAI 兼容预设选择（含本地 Ollama 免密）、草稿保留、按接口域名隔离密钥、LLM 截断拒绝缓存与「测试连接」按钮。
  - `content/reader.css`：重写为极简黑白/中性灰学术排版（36px 单行顶栏、无阴影扁平段落、克制左侧细线区分译文、移除绿色装饰胶囊与冗余横幅）。
  - `manifest.json`、`README.md`、`tests/integration-harness.js`：版本升至 `0.5.0`，同步测试断言与说明文档。
- **测试命令与结果**：
  - `node --check bootstrap.js && node --check content/core.js && node --check content/plugin.js` + 5 项 Node 单测（`bootstrap.test.cjs`、`core.test.cjs`、`translation.test.cjs`、`free-translation.test.cjs`、`providers-and-sdt.test.cjs`）全部通过。
  - `python3 scripts/build.py && python3 tests/package.test.py` 构建并校验 `dist/retero-0.5.0.xpi`（SHA-256 `e9d96c2dcca7ae8ee0f0d0424037c936b107d51b7cd630628930bc4f13c7e651`）通过。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**41/41 检查通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.5.0.json`。
- **未验证项**：人工桌面 GUI 视觉核查、外部真实翻译 API 网络实调、用户真实复杂期刊论文库实测。


## 2026-12-03：0.5.1 双栏长图注识别（字号 + 子图格式归并）与基因名误判修复

- **用户反馈**：*Nature* 双栏论文中，图注右栏续段（以 `b, c, ... d, ... e–g, ... h, ...` 开头、无 `Fig. 1` 前缀且字号小于正文）仍被误判为正文段落；同时询问若解析仍不理想是否考虑改为 PDF 内沉浸式覆盖翻译。
- **主要修改文件**：
  - `content/core.js`：新增 `looksLikeCaptionContinuation`、`looksLikeStrongStandaloneLegend` 与 Pass 2b/2c，综合子图字母格式（`a,` / `b, c,` / `e–g,` / `*P < 0.05` / `Scale bar` / `mean ± s.d.`）、空间邻接（同 Y 区间邻栏或紧邻下方）及块级小字号标记，将双栏/多段图注续段自动剥离正文并合并入对应图表的 `caption`；修复 `looksLikeAuthorByline` 避免将含数字基因名（如 `Cd80, Cd86, Cd40`）的正文首段误判为作者行。
  - `content/plugin.js`：新增 `extractBlockFontMetrics(structure)`，从 PDF.js `page.getTextContent()` 计算正文主导字号与各块中位字号并传入 `extractDocumentFromSDT`。
  - `tests/providers-and-sdt.test.cjs`：新增 Nature 双栏长图注（`Fig. 1 | ... a, ...` + 右栏 `b, c, ... h, ...` + 含 `Cd80/Cd86` 正文）回归测试。
  - `manifest.json`：版本升至 `0.5.1`。
- **测试命令与结果**：
  - 3 个 JS 语法检查 + 5 项 Node 单测 + `scripts/build.py` + `tests/package.test.py` 全部通过，产出 `dist/retero-0.5.1.xpi`。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**41/41 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.5.1.json`。
- **未验证项**：人工桌面 GUI 视觉核查、外部在线翻译接口实调、用户本地真实 *Nature* PDF 实测。


## 2026-12-03：0.6.0 右栏整页图表展示、`(1)`/`（1）` 子图注过滤与「PDF 译文」原位覆盖模式

- **用户需求**：右栏取消截图改为直接展示对应图表所在的整页 PDF；补全 `(1)` / `（1）` 类子图注过滤；新增可选的 PDF 内沉浸式覆盖翻译展示。
- **主要修改文件**：
  - `content/core.js`：扩展 `PANEL_LEAD_RE` 与 `PANEL_INLINE_RE`，支持 `(1)`、`（1）`、`(i)` 等编号子图注识别与归并。
  - `content/plugin.js`：新增 `renderFullPageViaPDFJS` 替代区域截图，右栏直接高清渲染图表所在整页 PDF 并按页缓存；顶栏新增 `双栏 | PDF 译文` 切换与 `setViewMode`、`renderPDFOverlays`、`translateCurrentPDFPage`、`clearPDFOverlays`，支持在原 PDF 页面上原位覆盖显示中文译文、点击切换原文/译文及「译本页」。
  - `content/reader.css`：优化顶栏单行不换行（36px 紧凑高度），确保 1000px 视口下整洁对齐。
  - `manifest.json`、`tests/providers-and-sdt.test.cjs`、`tests/integration-harness.js`：版本升至 `0.6.0`，补充 `(1)` / `（1）` 子图注单测与 `PDF 译文` 模式集成检查。
- **测试命令与结果**：
  - 3 个 JS 语法检查 + 5 项 Node 单测 + `scripts/build.py` + `tests/package.test.py` 全部通过，产出 `dist/retero-0.6.0.xpi`。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**43/43 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.6.0.json`。
- **未验证项**：人工桌面 GUI 视觉核查、外部在线翻译接口实调、用户真实 PDF 文献库实测。


## 2026-12-03：0.6.1 跨页寻图修复、list 型子图注过滤与「PDF 译文」左译右原并排

- **用户反馈**（附 *Cell* 2021 真实截图）：
  1. `Figure 4` 整页图在第 9 页、图注在第 10 页底部，右栏却显示了第 10 页纯文字页；
  2. 左栏仍残留被 SDT 解析为圆点列表的 `(B) Heatmap... (F) Volcano plot...` 子图注；
  3. 「PDF 译文」模式希望改为左边显示原版式覆盖译文、右边显示原版 PDF。
- **主要修改文件**：
  - `content/core.js`：取消跨页回查上一页大图时的 `captionNearPageTop` 限制，使位于页底的 *Cell* 图注也能正确定位到上一页大图；将 `list` 类型纳入 Pass 2b/2c 图注归并，并扩充 `LEGEND_BOILERPLATE_RE`（`Heatmap/Boxplots/Volcano plot showing`、`Kruskal-Wallis`、`Wilcoxon`、`Adjusted p value`）。
  - `content/plugin.js` & `content/reader.css`：将 `PDF 译文` 模式重构为左栏 `.rt-pdf-trans-pane`（渲染 PDF 整页 + 原位白底译文覆盖层，支持翻页联动与点击译/切回原文）+ 右栏原版 Zotero PDF 并排对照。
  - `manifest.json`、`tests/providers-and-sdt.test.cjs`、`tests/integration-harness.js`：版本升至 `0.6.1`，新增 *Cell* 跨页大图 + `list` 子图注回归单测并更新 `PDF 译文` 双栏集成检查。
- **测试命令与结果**：
  - 3 个 JS 语法检查 + 5 项 Node 单测 + `scripts/build.py` + `tests/package.test.py` 全部通过，产出 `dist/retero-0.6.1.xpi`。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**43/43 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.6.1.json`。
- **未验证项**：人工桌面 GUI 视觉核查、外部在线翻译接口实调、用户本地 *Cell* PDF 实测。


## 2026-12-03：0.6.2 右栏改为原生可滚动 PDF 自动跳图页、修复分隔线拖动敏感度

- **用户反馈**（附两张真实截图）：
  1. 左侧栏拖动分隔线太敏感，轻微移动即触发右侧大幅缩放；
  2. 插件手动离屏渲染 PDF 导致 *Cell* 特殊编码图像页变空白，且「PDF 译文」离屏页报「无法渲染该页 PDF」；
  3. 明确要求右栏不要自己渲染，直接使用可滚动的原版 PDF，左栏看哪段就自动跳转到该段对应图表所在的那一页，同时允许用户随时上下滚动查看 PDF 原文。
- **主要修改文件**：
  - `content/plugin.js`：右栏始终保持 Zotero 原生可滚动 PDF（`#split-view`），`activate()` 与 `showFigure()` 直接调用 `reader.navigate({ pageIndex: fig.pageIndex })` 跳转至图表所在页；右栏顶栏保留 `‹ 图表选择 ›`、`− / + / 适宽` 与 `定位本段`；移除报错的离屏「PDF 译文」页，顶栏回归 `双语 | 仅译 | 仅英`（选「仅译」即左纯译文右原版 PDF）；`bindDivider()` 拖动过程中仅更新 `--rt-left`，松手后再对齐右侧 PDF 布局，并去掉 `updatePDFLayout()` 中的强制 `page-width` 反复重缩放。
  - `manifest.json`、`tests/integration-harness.js`：版本升至 `0.6.2`，集成测试同步验证默认原生可滚动 PDF 与段落自动跳图页。
- **测试命令与结果**：
  - 3 个 JS 语法检查 + 5 项 Node 单测 + `scripts/build.py` + `tests/package.test.py` 全部通过，产出 `dist/retero-0.6.2.xpi`。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**36/36 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.6.2.json`。
- **未验证项**：人工桌面 GUI 视觉核查、外部在线翻译接口实调、用户本地 *Cell* PDF 实测。


## 2026-12-03：0.6.3 恢复并修复「PDF 译文」原位覆盖翻译模式

- **用户反馈**：明确要求保留并修复「PDF 译文」覆盖翻译模式（不能取消），与「双栏」模式共存。
- **主要修改文件**：
  - `content/plugin.js`：恢复顶栏 `双栏 | PDF 译文` 切换；重写 `renderFullPageViaPDFJS`，优先复用 Zotero 原生 PDF.js 已渲染页面画布（`pdfViewer.getPageView(pageIndex).canvas.toDataURL()`），未渲染页回退 Zotero 内置 `_pdfRenderer.renderRegionCrops(pageIndex, [viewRect])`，彻底解决此前跨区调用 `page.render()` 报「无法渲染该页 PDF」的问题。
  - `manifest.json`、`tests/integration-harness.js`：版本升至 `0.6.3`，集成测试新增验证「PDF 译文」左栏底图真实渲染（`naturalWidth > 0`）与切回双栏。
- **测试命令与结果**：
  - 3 个 JS 语法检查 + 5 项 Node 单测 + `scripts/build.py` + `tests/package.test.py` 全部通过，产出 `dist/retero-0.6.3.xpi`。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**39/39 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.6.3.json`。
- **未验证项**：人工桌面 GUI 视觉核查、外部在线翻译接口实调、用户本地 *Cell* PDF 实测。


## 2026-12-03：0.6.4 修复跨栏译文框重叠并将「PDF 译文」左栏改为连续垂直滚动流

- **用户反馈**（附截图）：
  1. 「PDF 译文」左栏中跨栏段落的译文框横向跨越中缝、与右栏译文框重叠；
  2. 要求「PDF 译文」左栏也改为像原版 PDF 一样的连续垂直滚动形式（不再单页按钮翻页）。
- **主要修改文件**：
  - `content/plugin.js`：新增 `splitPageRectsByColumn(rects, viewRect)` 按左栏/右栏/通栏拆分跨栏段落坐标并按面积切分译文，彻底解决跨栏重叠；将 `renderPDFOverlays()` 重构为全文档连续垂直滚动流（`1..N` 页按宽高比占位 + `IntersectionObserver` 懒加载 `renderSingleOverlayPage`）。
  - `manifest.json`：版本升至 `0.6.4`。
- **测试命令与结果**：
  - 3 个 JS 语法检查 + 5 项 Node 单测 + `scripts/build.py` + `tests/package.test.py` 全部通过，产出 `dist/retero-0.6.4.xpi`。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**39/39 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.6.4.json`。
- **未验证项**：人工桌面 GUI 视觉核查、外部在线翻译接口实调、用户本地 *Cell* PDF 实测。


## 2026-12-03：0.6.5 全量代码审计、前后页双向寻图（含 PDF.js 绘制指令复核）与 5 项隐藏 Bug 修复

- **用户需求**：对整体功能进行全面排查优化，修复潜在 Bug，并解决图与图注分处上下页时右栏有时跳转到图注页而非图片页的问题。
- **主要修改文件**：
  - `content/core.js`：升级跨页寻图为双向（先查 `pIdx - 1` 再查 `pIdx + 1`，覆盖 *Cell* 对向独立图注页），放宽邻页存在已配对图注时的误拦截以支持连续多页附图（`Fig. S1`→`S2`→`S3`），并增加纯矢量大图页低正文特征回退。
  - `content/plugin.js`：新增 `computePageGraphicScore` 与 `refineCrossPageFigureLocations`（通过 PDF.js `getOperatorList` 统计图像与矢量路径指令，将无 SDT 图块的图注页重定向到真正的相邻图片页）；当 `pageIndex !== captionPageIndex` 时提供 `图P / 注P` 标识与「看图注 / 看图片」一键切换；增加左栏滚动阅读 220ms 防抖自动跳图页；修复切换引擎调用旧 `renderFigureCaption` 报错、`quickSwitchProvider` 自定义域名密钥检查、`pdfViewer` 懒初始化、「译本页」漏跨页续段、「译全文」实时刷新覆盖层及 `legacyCredentialOrigins` 持久化，清理约 280 行旧版残留死代码。
  - `manifest.json`、`README.md`、`tests/providers-and-sdt.test.cjs`：版本升至 `0.6.5`，新增对向下一页大图与纯矢量跨页大图单测。
- **测试命令与结果**：
  - 3 个 JS 语法检查 + 5 项 Node 单测 + `scripts/build.py` + `tests/package.test.py` 全部通过，产出 `dist/retero-0.6.5.xpi`（SHA-256 `0410bfa91ea3fbc2ffc47b676cad146f8f1e6cef2f9fa9cb04ecbe11b6a03817`）。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**39/39 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.6.5.json`。
- **未验证项**：人工桌面 GUI 视觉核查、外部在线翻译接口实调、用户本地真实多期刊 PDF 文献库实测。


## 2026-12-04：0.6.6 前端学术阅读风格升级（暖纸色、墨蓝主题色、衬线与中文排版、间距优化）

- **用户需求**：按既定前端风格修改清单升级最新版本外观，兼顾学术简洁感与温和易读性（颜色、字体、间距、当前段高亮、工具栏与图表区细节）。
- **主要修改文件**：
  - `content/reader.css`：
    1. 颜色体系：以暖纸色（`--rt-paper: #faf7f0`、`--rt-surface: #fffdf8`、`--rt-studio: #f1ede4`、`--rt-border: #e8e2d6`）与暖墨文字（`--rt-ink: #2b2a27`、`--rt-ink-2: #4a4740`）替换全部冷色调 zinc 灰，引入唯一墨蓝主题色（`--rt-accent: #3d5a80`）及柔和选区高亮；
    2. 字体排版：根字号升至 `13px` 并开启 `-webkit-font-smoothing: antialiased`；英文正文与标题统一采用 `"Iowan Old Style", Charter, Georgia, "Noto Serif", serif`（行高 `1.7`、开启 kerning/ligature），标题加 `40px × 2px` 墨蓝短下划线；中文译文采用 `0.94×` 字号、`1.9` 行高、`0.02em` 字距与两端对齐；
    3. 间距与当前段样式：`.rt-stream` 宽 `68ch`、左栏顶部留白 `48px`、段落底距 `1.1em`、中英文间距 `0.55em`、章节标题上距 `2.2em`、参考文献上距 `48px`；去掉中文译文左侧竖线，当前段采用 `--rt-accent-soft` 背景与 `3px` 墨蓝左边框；
    4. 工具栏与图表/PDF 译文区：顶栏高度 `40px`、半透明暖白磨砂背景、控件圆角 `6px`/高度 `28px`、图表卡片与 PDF 译文页改用暖调阴影、图注改用 `14px` 衬线与墨蓝加粗标签、PDF 译文覆盖框改用暖白底。
  - `manifest.json`、`README.md`：版本升至 `0.6.6`。
- **测试命令与结果**：
  - `python3 scripts/build.py` 与 `python3 tests/package.test.py` 通过，产出 `dist/retero-0.6.6.xpi`。
  - `node --check bootstrap.js`、`node --check content/core.js`、`node --check content/plugin.js` 及 5 组 Node 单测（`bootstrap.test.cjs`、`core.test.cjs`、`translation.test.cjs`、`free-translation.test.cjs`、`providers-and-sdt.test.cjs`）全部通过。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf --expected-figures 2 --capture` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**40/40 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.6.6.json`；已核看无头截图确认暖纸底色、墨蓝主题色、标题短线及衬线排版渲染正常。
- **未验证项**：人工在桌面 GUI 中交互核看「仅译」「仅英」「PDF 译文」模式及暗色场景（第 6 节多主题切换本次未纳入）。


## 2026-12-04：0.6.7 插件显示名称更名为 Folio

- **用户需求**：将插件显示名称更换为简短英文名 `Folio`（保留原有插件 ID `retero@local.reader`、设置键 `retero.settings` 与缓存目录 `retero`）。
- **主要修改文件**：
  - `manifest.json`：`"name"` 改为 `"Folio"`，版本升至 `0.6.7`。
  - `content/plugin.js`：将顶栏品牌文字（`.rt-brand`）、工具菜单项（`Folio · 双语阅读`）、按钮提示、弹窗标题与使用说明标题更新为 `Folio`。
  - `README.md`：更新标题、安装包路径为 `dist/retero-0.6.7.xpi` 及菜单入口名称。
- **测试命令与结果**：
  - `python3 scripts/build.py` 与 `python3 tests/package.test.py` 通过，产出 `dist/retero-0.6.7.xpi`。
  - `node --check`（3 个 JS 文件）及 5 组 Node 单测全部通过。
  - `python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf --expected-figures 2 --capture` 在隔离临时配置完成真实 Zotero 10.0.9 无头验证，**40/40 通过**（exit 0），报告见 `tests/reports/zotero-10.0.9-v0.6.7.json`。
- **未验证项**：人工桌面 GUI 核看菜单项与使用说明弹窗文字。


## 2026-12-04：T1 文档与约束对齐（0.6.7）

- **用户需求**：对齐 `README.md`、`AGENTS.md` 与当前 0.6.x 实际代码实现（双栏 / PDF 译文双模式、右栏原生可滚动 PDF 自动跳到图所在页），清理已废弃的图表卡片/缩放控件描述。
- **主要修改文件**：
  - `README.md`：移除已不存在的图表卡片、`1:1`、`适应`、双击 `180%`、拖拽平移、「原始 PDF / 对应图表」切换等描述；按 `content/plugin.js`（`buildAside`、`showFigure`、`toggleFigureOrCaptionPage`、`setViewMode`）改写右栏原生 PDF 跳页、`‹ 下拉 ›`、`看图注 / 看图片`、`− % + 适宽 定位本段` 与「PDF 译文」模式说明；将「译图注」标为 0.7.0 计划中（尚未实现）；将最新测试报告链接更新为 `tests/reports/zotero-10.0.9-v0.6.7.json`（保留 0.5.0 公开论文基线并注明尚未复测）。
  - `AGENTS.md`：标题显示名统一为 `Folio（原名知译 · PaperLoom）`，将「当前产品约束（0.5.0）」更新为「当前产品约束（0.6.x）」以反映双模式与右栏原生 PDF 跳页方案，其余规则保持不变。
- **核对命令与结果**：
  - `grep -nE "1:1|对应图表|适应|180%|拖拽平移|原始 PDF|译图注" README.md`：确认 `1:1`、`对应图表`、`适应`、`180%`、`拖拽平移` 均无匹配；仅第 31 行包含「译图注（计划中，尚未实现）」及第 74 行包含普通名词「原始 PDF」。
  - 本任务仅修改文档，未改动 `content/`、`bootstrap.js`、`manifest.json`，未运行构建或 Zotero 集成测试。
- **未验证项**：插件内 `help()` 对话框“联网与计费”补充将在 T3 执行。


## 2026-12-04：T2 死代码清理与 Provider 适配器抽取（0.6.7）

- **用户需求**：按优化计划 T2 清理旧版图表视图死代码与无用 CSS，合并 `credentialScope` 单一实现，并将 `performTranslation` 中 9 种翻译引擎的请求构造与响应解析抽离为纯函数适配器（保持请求行为与缓存结构不变，保留 `translateCaption` 与 `cropStore` 透传，不改版本号）。
- **主要修改文件与原因**：
  - `content/core.js`：
    1. 新增纯函数 `buildProviderRequests(metaOrId, settings, text, context, secret, helpers)` 与 `parseProviderResponse(metaOrId, status, data)` 并导出；
    2. 合并 `credentialScope(provider, base)`：统一回退 `meta.defaultBase` 并经 `validateHttpsUrl` 校验。行为说明：`localhost`/`127.0.0.1`/`[::1]` HTTP 返回 `${id}@${origin}`（与旧实现一致）；带路径 `base` 截取 `origin`（与旧实现一致，兼容已保存的 `legacyCredentialOrigins`）；非法地址或非本机 `http://` 统一返回 `""`（此前 `plugin.js` 使用 `new URL().origin` 会为 `http://example.com` 生成作用域、对无效 URL 回退 `meta.id`）；
    3. 删除不再使用的 `parsePage` 与 `figuresFrom`。
  - `content/plugin.js`：
    1. `performTranslation` 收缩为配置/密钥校验 → `ReteroCore.buildProviderRequests` → 逐个 `fetchWithRetry` → `ReteroCore.parseProviderResponse` → `joinTranslatedChunks`；
    2. 删除 `renderedFigures`、`figureZoom`、`figureFit`、`renderFigureImages`、`credentialScope`（改用 `ReteroCore.credentialScope` 并对空作用域做保护）；将初始 `this.rightMode` 由 `"figure"` 改为 `"pdf"`（保留 `rightMode` 属性以兼容 `tests/integration-harness.js`）；保留 `translateCaption` 与 `cropStore`（`figures` 字段原样透传读写）。
  - `content/reader.css`：删除 13 个 `.rt-figure-*` 类（含滚动条选择器）及 `.rt-pdf-trans-nav` 类。
  - `tests/core.test.cjs`：同步移除 `parsePage` 与 `figuresFrom` 断言。
  - `tests/integration-harness.js`：将 `paperView.renderFigureImages(fig)` 替换为直接调用 `paperView.renderFullPageViaPDFJS(fig.pageIndex)`。
  - `tests/providers-adapter.test.cjs`（新增）：全模拟数据覆盖 9 种引擎的请求快照、成功响应解析、HTTP/截断/额度/错误码异常解析，以及 `credentialScope` 边界用例。
- **测试命令与结果**：
  - 重构前对旧 `performTranslation` 采集 9 引擎请求快照（固定 `Date.now`、`Math.random`、`randomUUID`），重构后逐字段比对 `url`、`method`、`headers`、`body`、`redirect` 全部 9/9 一致。
  - `node --check bootstrap.js && node --check content/core.js && node --check content/plugin.js` 与 6 组 Node 单测（`bootstrap.test.cjs`、`core.test.cjs`、`free-translation.test.cjs`、`providers-adapter.test.cjs`、`providers-and-sdt.test.cjs`、`translation.test.cjs`）全部通过（全部使用本地模拟数据，未联网）。
- **未验证项**：本任务未执行 `scripts/build.py` 打包及真实 Zotero 10.0.9 集成测试（计划于 T6 统一运行）。


## 2026-12-04：T3 健壮性修复、右栏译图注弹层与联网说明（0.6.7）

- **用户需求**：按优化计划 T3 与用户决策完成健壮性修复：标签/主窗口关闭清理、批量容错、指数退避与 `Retry-After` 重试、服务端错误脱敏、多引擎 `drafts` 保存与旧来源兼容测试连接、多请求 `AbortController` 集合中止、Zotero `LoginManager` 核查与异步封装、右栏「译图注」小弹层，以及 `help()` 对话框“联网与计费”说明。
- **LoginManager 核查结论**：只读检查 `/Applications/Zotero.app/Contents/Resources/omni.ja` 中的 `modules/LoginManager.sys.mjs`，确认 `findLogins(origin, formActionOrigin, httpRealm)` 仍可用（同步），同时存在 `async searchLoginsAsync(matchData)` 与 `async addLoginAsync(login)`（`modifyLogin` / `removeLogin` 仍为同步）。已在 `content/plugin.js` 封装 `getSecret` / `setSecret`（优先使用异步接口，并保留 `findLogins` / `addLogin` 同步回退）。
- **主要修改文件与原因**：
  - `bootstrap.js`：`onMainWindowUnload` 调用 `Retero.onMainWindowUnload(window)` 清理该窗口内关联的阅读视图。
  - `content/core.js`：新增并导出 `sanitizeErrorText`（脱敏密钥并截断 200 字符）、`parseRetryAfterMs`（解析秒/日期并封顶 10s）、`isFatalBatchError`（识别 401/403、额度耗尽、缺配置、`AbortError`）、`mergeProviderDrafts`（合并保留多引擎 `drafts`）。
  - `content/plugin.js`：
    1. 注册 `Zotero.Notifier` `file/close` 观察者及 `reader._iframeWindow` `unload` 监听，标签/窗口关闭时调用 `closeView(reader)` 执行 `view.destroy()` 并从 `Retero.views` 移除；
    2. 维护 `this.activeRequests`（`Set<AbortController>`），停止按钮与 `destroy()` 中调用 `abortAllRequests()`；
    3. `fetchWithRetry` 对 429/500/502/503/504 最多重试 3 次（指数退避并遵守 `Retry-After`，最长 10s，支持 `AbortSignal` 立即中断），`performTranslation` 提取并脱敏服务端错误体前 200 字符；
    4. 抽取 `runBatch` 统一 `translateAll` / `translateCurrentPDFPage` 容错：单段失败继续、致命错误立即停止、连续失败 3 段停止，结束提示 `成功 N / 失败 M，可再次点击重试失败段`；
    5. 设置保存调用 `mergeProviderDrafts` 保留其他引擎 `drafts`，测试连接传入 `legacyCredentialOrigins`；
    6. `buildAside()` 新增「译图注」按钮与 `.rt-caption-popover` 轻量弹层，复用缓存和 `translateCaption`，无图注时禁用；
    7. `help()` 新增“4. 联网与计费（9 种翻译服务）”一节，与 `README.md` 保持一致。
  - `content/reader.css`：为 `.rt-aside` 增加 `position: relative`，新增 `.rt-caption-popover` 相关样式。
  - `tests/robustness.test.cjs`（新增）：模拟 `fetch` 覆盖重试退避、`Retry-After` 封顶、错误脱敏、批量容错分支、`drafts` 合并、`LoginManager` 异步封装与视图关闭清理。
  - `tests/integration-harness.js`：增加 `help()` 联网与计费检查、右栏「译图注」按钮与弹层检查、关闭阅读标签后 `Retero.views.size` 回到 0 的检查。
- **测试命令与结果**：
  - `node --check bootstrap.js && node --check content/core.js && node --check content/plugin.js && node --check tests/integration-harness.js`：全部通过。
  - `tests/*.test.cjs` 全部 7 组 Node 单测（`bootstrap.test.cjs`、`core.test.cjs`、`free-translation.test.cjs`、`providers-adapter.test.cjs`、`providers-and-sdt.test.cjs`、`robustness.test.cjs`、`translation.test.cjs`）：全部通过（模拟环境，未联网）。
- **未验证项**：本任务未运行 `scripts/build.py` 打包及真实 Zotero 10.0.9 集成测试（留待 T6 统一验证）。


## 2026-12-04：T4 性能优化（0.6.7）

- **用户需求**：按优化计划 T4 完成性能优化：配置快照与 `translationKey` 记忆化、`pageIndex → paragraphs[]` 索引与增量覆盖层刷新、`save()` 防抖写盘与结束/销毁/卸载立即落盘、`renderedPages` 8 页 LRU 与覆盖层离屏释放、`IntersectionObserver` 维护可见页集合替代 `getBoundingClientRect()` 遍历。
- **主要修改文件与原因**：
  - `content/plugin.js`：
    1. 新增 `this._cfg` / `this._cfgSig` / `this._tkeyCache` 及 `invalidateConfigCache()`，在 `init()`、快捷切换引擎及设置保存时失效缓存；`translationKey(p)` 复用缓存配置并对有 `p.id` 的段落按 `${cfgSig}\0${p.id}` 记忆 MD5 结果，兼容无 `id` 对象（如 `translateCaption`）。
    2. 新增 `rebuildParagraphPageIndex()` 在 `loadFromNativeSDT` 后构建 `this.paragraphsByPage`（`Map<pageIndex, Paragraph[]>`）；`renderSingleOverlayPage` 仅遍历当页段落；新增 `refreshOverlayPages(p)` 仅刷新含 `p` 的已加载页面，`translateAll` / `translateCurrentPDFPage` 的 `onItemSuccess` 改为增量调用 `refreshOverlayPages(p)`。
    3. `save(immediate = false)` 默认防抖 1.5s 写盘，新增 `flushSave()` 在 `runBatch` `finally`、`destroy()` 与 `Retero.shutdown()` 立即落盘；单段手动翻译（`inBatch = false`）与图注翻译仍立即落盘。
    4. `renderedPages` 通过 `_setRenderedPage` 维护最多 8 页的 LRU 缓存（命中移至末尾，超出淘汰最久未用页）；覆盖层 `IntersectionObserver` 维护 `this.visibleOverlayPages`（记录各可见页 `intersectionRatio`），当页面离开视口且已加载图片时释放 `img.removeAttribute("src")` 并清除 `stage.dataset.imgLoaded`。
    5. `getVisibleOverlayPageIndex()` 直接读取 `this.visibleOverlayPages` 中 `intersectionRatio` 最大者，不再遍历全部页面调用 `getBoundingClientRect()`。
  - `tests/performance.test.cjs`（新增）：构造 30 页 × 300 段合成数据验证上述 5 项优化并输出量化对比。
  - `tests/translation.test.cjs`、`tests/providers-and-sdt.test.cjs`：在直接篡改 mock `settings` 对象后补充 `view.invalidateConfigCache()` 以适配配置缓存。
- **量化前后对比（模拟环境 30 页 × 300 段）**：
  - 单页覆盖层渲染 `translationKey` 调用次数：优化前 `300` 次/页 → 优化后 `10` 次/页；同页二次渲染 `Zotero.Prefs.get` 调用 `0` 次、`md5` 调用 `0` 次。
  - 批量翻译 50 段写盘次数：优化前 `50` 次 → 优化后 `1` 次（防抖 + `runBatch` 结束 `flushSave()`）。
  - `renderedPages` 缓存上限：优化前无上限 → 优化后稳定 `<= 8` 页（连续渲染 15 页后仍为 `8` 页）。
- **测试命令与结果**：
  - `node --check bootstrap.js && node --check content/core.js && node --check content/plugin.js && node --check tests/integration-harness.js`：全部通过。
  - `for f in tests/*.test.cjs; do node "$f"; done`：全部 8 组 Node 测试（含 `tests/performance.test.cjs`）通过（模拟环境，未联网）。
- **未验证项**：本任务未执行 `scripts/build.py` 打包及真实 Zotero 10.0.9 集成测试（留待 T6 统一验证）。


## 2026-12-04：T5 SDT 解析拆分 + golden 测试（0.6.7）

- **用户需求**：按优化计划 T5 先用合成 PDF 在隔离 Zotero 环境导出 SDT 快照并建立 golden 测试，再将 `content/core.js` 中的 `extractDocumentFromSDT` 按 Pass 拆分为职责清晰的独立函数，保持行为完全不变。
- **主要修改文件与原因**：
  - `tests/fixtures/sdt-academic.json`（新增，约 51 KB）：在隔离临时 profile 下运行真实 Zotero 10.0.9 无头实例导入合成 PDF `tests/fixtures/academic-paper-fixture.pdf`，导出 `structure`（22 个内容块、4 页）、`blockFontMeta`（headless 下未触发字体度量故为 `null`）及拆分前 `extractDocumentFromSDT` 输出（16 个 `items`、3 个 `figures`、6 条 `refToFigureKey`）。未包含任何受版权保护的外部论文。
  - `tests/sdt-golden.test.cjs`（新增）：读取 `tests/fixtures/sdt-academic.json`，调用 `ReteroCore.extractDocumentFromSDT(structure, blockFontMeta)`，逐项比对 `items`（`id`、`type`、`text`、`heading`、`isDocTitle`、`isReference`、`isMath`、`translatable`、`visualRefs`、`pageIndex`）、`figures`（`key`、`label`、`pageIndex`、`captionPageIndex`、`caption`）与 `refToFigureKey`。拆分前后均运行通过。
  - `content/core.js`：将 `extractDocumentFromSDT` 按现有 Pass 注释拆分为 5 个独立函数并通过 `ctx` 传递共享状态：`collectTopBlocks`、`detectMarginHeaders`、`pairVisualsAndCaptions`、`absorbCaptionContinuations`、`buildReadingItems`；`extractDocumentFromSDT` 保持原有签名与导出 API 不变。
- **测试命令与结果**：
  - 真实 Zotero 10.0.9 隔离快照导出（合成 PDF `tests/fixtures/academic-paper-fixture.pdf`）：成功导出 `tests/fixtures/sdt-academic.json`。
  - `node --check bootstrap.js && node --check content/core.js && node --check content/plugin.js`：通过。
  - `for f in tests/*.test.cjs; do node "$f"; done`：全部 9 组 Node 测试（含 `tests/sdt-golden.test.cjs` 与 `tests/providers-and-sdt.test.cjs`）全部通过。
- **未验证项**：本任务未运行 `scripts/build.py` 打包及完整 `tests/run_zotero_integration.py` 集成测试（留待 T6 统一验证）；`sdt-academic.json` 是在 `blockFontMeta: null` 条件下导出的，含 `blockFontMeta` 字体大小的分支由 `tests/providers-and-sdt.test.cjs` 中的模拟用例覆盖。


## 2026-12-04：0.7.0 发布与全量验证

- **用户需求**：完成任务 T6（发布 0.7.0 + 全量集成验证），同步版本号与文档、增加构建版本一致性校验、打包 `dist/retero-0.7.0.xpi`、运行全部语法检查与 9 组 Node 单测、运行真实 Zotero 10.0.9 隔离集成测试并核看截图。
- **主要修改文件与原因**：
  - `manifest.json`：版本由 `0.6.7` 升至 `0.7.0`。
  - `README.md`：标题更新为 `# Folio 0.7.0 使用说明`，安装包路径改为 `dist/retero-0.7.0.xpi`，将「译图注」小弹层从“计划中，尚未实现”更新为当前已实现说明，测试报告链接更新为 `tests/reports/zotero-10.0.9-v0.7.0.json`。
  - `scripts/build.py`：增加断言检查 `README.md` 首行标题版本号与 `manifest.json` `version` 一致。
  - `content/plugin.js`：`shutdown()` 清理 `this.buttons` / `this.menus` 时增加 `Cu.isDeadWrapper` 与 `try/catch` 防护，修复已关闭阅读标签导致 `button.remove()` 抛出 `TypeError: can't access dead object` 的真实 Zotero 退出异常。
  - `tests/integration-harness.js`：第 213 行在检查 `paperView.doc.body.classList` 前先判断 `Cu.isDeadWrapper(paperView.doc)`，避免标签页关闭后访问已销毁文档对象报错。
  - `dist/retero-0.7.0.xpi` & `tests/reports/zotero-10.0.9-v0.7.0.json`：构建并生成 0.7.0 发布包与集成测试报告。
- **测试命令与结果**：
  - 打包与校验：`python3 scripts/build.py && python3 tests/package.test.py` 通过，产物 `dist/retero-0.7.0.xpi`（SHA-256: `417209dc5856748286aa500111cad1ade32187c3b2b01cb49165c964c556f06c`）。
  - 语法检查：`node --check bootstrap.js && node --check content/core.js && node --check content/plugin.js && node --check tests/integration-harness.js` 全部通过。
  - Node 单测：全部 9 组（`bootstrap.test.cjs`、`core.test.cjs`、`translation.test.cjs`、`free-translation.test.cjs`、`providers-and-sdt.test.cjs`、`providers-adapter.test.cjs`、`robustness.test.cjs`、`performance.test.cjs`、`sdt-golden.test.cjs`）全部通过（模拟环境，未联网）。
  - 真实 Zotero 10.0.9 集成测试：`python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf --expected-figures 2 --capture` 在隔离临时配置中运行，**45/45 checks passed**（exit code 0），含新增的 `Help dialog includes network and billing section`、`Caption translate button exists in right toolbar`、`Caption popover displays figure caption`、`Closing all reader tabs clears Retero.views to 0`。
  - 截图人工视觉核对：查看隔离目录生成的 `reader-preview.png`，顶栏单行 40px、暖纸色左栏（标题、选中态 `1. Introduction` 与右上角 `译` 按钮、英文排版）、右栏原生 PDF 与 `Fig. 1 · P1` / `译图注` 工具栏均渲染正常。
- **未验证项**：
  - 真实外部网络翻译 API 调用（单测与集成测试均使用模拟响应）。
  - 外部 14 页公开论文 `--report-suffix=-public` 复测（本工作区未提供该外部 PDF）。
  - 用户正式 Zotero 文献库与正式配置下的手工桌面交互。







