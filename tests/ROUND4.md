# 第四轮：0.4.0 多翻译器、极简沉浸阅读与段落联动图表缩放

## 结果

本机 Zotero 10.0.9，在全新隔离的临时 profile/data 中使用 `tests/fixtures/reader-fixture.pdf` 与 `tests/fixtures/academic-paper-fixture.pdf` 执行真实无头集成测试，**34/34 项检查通过**，进程退出码 0。发行包 `dist/retero-0.4.0.xpi` 源码与被测源码逐字节一致，SHA-256 及详情见 [`reports/zotero-10.0.9-v0.4.0.json`](file:///Users/xuzh/Documents/ChatGPT/retero/tests/reports/zotero-10.0.9-v0.4.0.json)。未修改用户正式库，未向外部网络发送任何真实翻译请求。

## 验证内容

1. **左栏极简沉浸阅读与 SDT 优化解析**：
   - 无冗余的逐段提示文本（移除旧版“点击本段，再选择……”）；支持“双语 / 仅译 / 仅英”模式切换与 12–28px 字号持久化。
   - 4 页合成学术论文提取出 10 个正文段落与折叠参考文献区，3 个图表（Figure 1、Figure 2、Table 1）与图注被自动抽离并配对。
2. **右栏段落联动图表与缩放 + 原始 PDF 切换**：
   - 右栏默认进入“对应图表”模式，渲染真实裁剪 PNG 图像（`naturalWidth > 0`）；`setFigureZoom(2)` 使显示宽度真实放大，`fitFigure()` 恢复自适应。
   - 激活引用 `Figure 1A` 的段落时，右栏自动匹配并切换到 `fig:1`。
   - 一键切换“原始 PDF”后，原有 `#primaryView._iframe` 原位复用（未移动或重建），接收鼠标命中测试且独立滚动，再切回“对应图表”正常隐藏原生 PDF。
3. **9 种翻译服务与使用说明**：
   - 设置弹窗包含全部 9 个服务选项；内置「说明」使用指南弹窗正常打开与关闭。
   - 5 项 Node 单元测试验证 Google Free、百度（MD5 签名）、有道（SHA-256 v3 签名）、DeepL（Free/Pro 自动识别）、Gemini（header 鉴权）、Claude（Messages API）、DeepSeek、OpenAI 与 MyMemory 的请求构造与响应提取，以及 SDT 多子图合并、跨断句拼接与参考文献归组。
4. **生命周期恢复**：工具栏高度 38px（1000px 视口），拖动分隔线、双文献偏好复用、退出与卸载清理完整。

## 未验证范围与复现

- 未在真实桌面 GUI 窗口做人工视觉查验；未实调外部在线免费/付费 API。
- 复现命令：

```sh
node --check bootstrap.js && node --check content/core.js && node --check content/plugin.js
node tests/bootstrap.test.cjs && node tests/core.test.cjs && node tests/translation.test.cjs && node tests/free-translation.test.cjs && node tests/providers-and-sdt.test.cjs
python3 scripts/build.py && python3 tests/package.test.py
python3 tests/run_zotero_integration.py --article tests/fixtures/academic-paper-fixture.pdf
```
