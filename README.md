# Folio 0.6.7 使用说明

面向 **Zotero 10.0.9** 的学术文献双语沉浸阅读插件（支持「双栏重排对照」与「PDF 原位覆盖译文」双模式）：
- **双栏模式**：左栏基于 Zotero 结构化阅读引擎（SDT）与 PDF 块级字号分析，自动剥离页眉页脚、无关横幅标题及多栏/列表型长图注，合并跨栏与跨页断句，折叠文末参考文献；右栏直接复用 **Zotero 原生可滚动 PDF**，左栏阅读或点击引用图表的段落时，右栏自动跳转到**真正的图片所在页**（支持图/图注分处上下页自动识别与一键切换，也可随时自由滚动查看 PDF 原文）。
- **PDF 译文模式**：左栏为全文档连续垂直滚动的原版式 PDF 覆盖译文（按左栏/右栏/通栏独立覆盖不串栏，支持点击段落翻译或切回看原文、一键「译本页」），右栏同步展示原版 Zotero PDF。
- **多翻译引擎**：内置 **9 种翻译服务**，顶部工具栏支持一键快捷切换引擎，各引擎配置独立记忆互不覆盖；OpenAI 兼容接口内置硅基流动、通义千问、智谱 GLM、Kimi 与本地 Ollama（`localhost` 免密）快捷预设，设置内支持一键测试连接。

---

## 一、安装与升级

1. 下载或构建安装包 `dist/retero-0.6.7.xpi`。
2. 打开 Zotero，进入 **工具 → 插件（Add-ons）→ 右上角齿轮图标 → Install Add-on From File...**，选择 `dist/retero-0.6.7.xpi`。
3. 如从旧版升级，直接覆盖安装并重启 Zotero；原有插件 ID `retero@local.reader`、设置键 `retero.settings`、已保存的密钥与本地译文缓存位置保持兼容。

---

## 二、快速上手

1. **进入双语阅读**：在 Zotero 中打开任意一篇 PDF 文献，点击阅读器右上角工具栏中的 **「双语阅读」** 按钮（或点击顶部菜单 **工具 → Folio · 双语阅读**）。
2. **极简沉浸左栏**：
   - 未翻译的段落只保留干净的英文排版，无冗余提示文字。
   - 鼠标悬停或点击选中任意段落时，右上角会浮现轻量化 **「译」** 按钮；也可直接**双击段落**或点击顶部 **「译本段」** 翻译当前段落。
   - 顶部提供 **「双语 / 仅译 / 仅英」** 一键切换，以及 **12–28 px 字号**调节。
   - 文末参考文献自动识别并折叠为 **「参考文献（N 条 · 点击展开）」**，且点击 **「译全文」** 时会自动跳过参考文献与公式块，节省额度。
3. **右栏图表联动与缩放**：
   - 滚动或点击左栏引用 `Figure X` / `Fig. X` / `Table X` 的段落时，右栏会自动匹配并截取对应高清图表及完整图注。
   - 若某段未引用新图表，右栏会保留当前图表防止画面闪烁；也可点击左栏段落底部的图号标签（如 `Fig. 1`）或右上角 `‹` / `›` 下拉框自由切换全文图表。
   - **缩放与平移**：使用右栏顶部 `−` / `百分比输入框` / `+` / `适应` / `1:1` 调节大小；支持按住 **`Ctrl` / `Cmd` + 鼠标滚轮** 缩放、**双击图片**在适应与 180% 间切换，以及**鼠标左键按住拖拽平移**。
   - **图注翻译与原 PDF 切换**：图注卡片提供 **「译图注」** 和 **「跳转 PDF 页」**；随时点击右栏左上角 **「原始 PDF」** 即可切回原始 PDF 视图（可独立滚动与原生缩放），再点 **「对应图表」** 即可切回。
4. **调整分栏与退出**：
   - 拖动左右两栏中间的竖向分隔线可调整宽度比例（25%–75%），双击或聚焦后按 `Home` 恢复 50:50 均分；字号、显示模式和分栏比例会跨文献自动记忆。
   - 点击顶部 **「返回 PDF」** 退出双语视图并恢复 Zotero 原生界面。

---

## 三、9 种翻译服务配置与计费说明

点击顶部当前翻译服务的名称进入设置。服务分为免费免密、传统 API 和大模型，切换时会记住各服务的接口、模型和应用 ID。兼容接口提供预设，也可填写账户支持的模型。

- 少量试译可先用 **MyMemory**。需要连续阅读且已配置账户时，可在 **DeepL** 和大模型服务中选一个。DeepL 按字符处理译文，大模型可参考相邻段落统一术语。
- 软件按当前选择发送请求，遇到限额、密钥错误或网络问题时会报错。全文翻译会跳过当前配置下已缓存的段落。
- 使用旧版默认模型的用户，需要在设置里选用下面更新的模型。切换到新接口地址后请保存该地址所用的密钥。本地 Ollama 可免填密钥。

| 服务 | 类型 | 需要配置 | 额度 / 计费与特点说明 |
| :--- | :--- | :--- | :--- |
| **MyMemory** | 免费免密 | 无需 Key | 匿名约每日 5,000 字符、单次最多 500 UTF-8 字节（插件自动按 <=450 字节切块），仅传待译段；额度可能按公网 IP 共享，专业术语需人工核对。 |
| **Google 翻译（免费）** | 免费免密 | 无需 Key | 使用非官方公开接口，直译速度快、适合快速通读；不保证长期稳定性及所有网络环境直连可达性，高频请求可能受限。 |
| **百度翻译开放平台** | 传统 API | APP ID + 密钥 | 个人标准版通常有每月免费字符额度，超出按字符计费，受 QPS 限制。使用 MD5 签名，可自定义接口地址。 |
| **有道智云文本翻译** | 传统 API | 应用 ID + 密钥 | 使用 SHA-256 v3 签名，新账户通常含体验金，按有道智云字符计费规则扣费。 |
| **DeepL API** | 专业翻译 | API Key | 留空地址时，末尾带 `:fx` 的 Key 自动走 `api-free.deepl.com`，正式 Key 走 `api.deepl.com`；Free 版每月有免费字符额度。 |
| **DeepSeek** | 大模型 AI | Base URL + 模型 + Key | OpenAI 兼容格式（默认 `deepseek-flash`），附带前后文语境以统一学术术语，按 token 计费。 |
| **OpenAI 及兼容接口** | 大模型 AI | Base URL + 模型 + Key | 默认 `https://api.openai.com/v1`（`gpt-4o-mini`）。也可填入通义千问、智谱 GLM、Kimi、硅基流动或本地 Ollama 的兼容地址与模型名。 |
| **Google Gemini** | 大模型 AI | Base URL + 模型 + Key | 官方 `generateContent` 接口（默认 `gemini-3.5-flash-lite`），Key 通过请求头 `x-goog-api-key` 发送，带上下文提示词，按 Google AI 规则计费。 |
| **Anthropic Claude** | 大模型 AI | Base URL + 模型 + Key | 官方 Messages API（默认 `claude-haiku-5-5`），按 token 计费。 |

### 隐私与缓存安全
- API 密钥存于 Zotero **登录管理器（Login Manager）**，按服务与接口的网络来源查找。
- 翻译请求发送待译文字与服务所需认证信息。AI 大模型另接收少量相邻文字供术语参考。PDF 文件与图表裁剪均在本机处理。
- Zotero 数据目录 `retero/` 按文献、服务、接口、模型和原文缓存译文。原文因重新合段发生变化时会生成新的缓存条目。

---

## 四、测试与使用边界

- 隔离 Zotero 10.0.9 的测试记录见 [合成 PDF 报告](tests/reports/zotero-10.0.9-v0.5.0.json) 和 [公开双栏论文报告](tests/reports/zotero-10.0.9-v0.5.0-public.json)。测试验证了插件加载、正文显示、图表裁剪和基本交互，未发送待译文字给外部服务。
- 遇到图注与图片分居相邻页时，右栏会分别标记图页和图注页。图注附近缺少明确图块时，插件按版面估算裁剪位置并标记，可点「跳转 PDF 页」核对。
- 段落重排和图表边界仍依赖 Zotero SDT 和 PDF 版面。扫描件需要先做 OCR。复杂排版、跨多页或图注缺失的情况可能仍需查看原始 PDF。
- 默认模型以服务商文档为准。本文档所列额度、可用模型和价格由服务商维护。 [DeepSeek](https://api-docs.deepseek.com/updates/) · [Gemini](https://ai.google.dev/gemini-api/docs/deprecations) · [Claude](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide)

---

## 五、开发与构建命令

```sh
node --check bootstrap.js
node --check content/core.js
node --check content/plugin.js
node tests/bootstrap.test.cjs
node tests/core.test.cjs
node tests/translation.test.cjs
node tests/free-translation.test.cjs
node tests/providers-and-sdt.test.cjs
python3 scripts/build.py
python3 tests/package.test.py
python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf --expected-figures 2
python3 tests/run_zotero_integration.py --article /path/to/s41420-025-02619-1.pdf --report-suffix=-public --expected-figures 7 --capture
```
