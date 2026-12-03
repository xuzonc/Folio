# 第一轮真实 Zotero 测试

- 应用：本机正式安装的 Zotero 10.0.9，插件代码 0.1.3。
- 环境：独立 `/tmp/retero-integration/profile` 与临时数据目录，无正式库内容或账户。应用以 headless 模式启动，由测试插件在实际阅读器 DOM 中操作。测试进程已正常退出。
- 输入：`fixtures/reader-fixture.pdf`，合成的单页文字 PDF，包含 Figure 1C、Figure 1A 和 Fig. 1 图注。
- 执行脚本：`integration-harness.js`，仅装载进临时测试包，不包含在发行 XPI 内。测试包的 manifest、core、plugin、CSS 与发行包逐字节一致；bootstrap 额外注入了测试脚本调用。
- 结果：18/18 检查通过。机器可读结果及发行包 SHA-256 在 `reports/zotero-10.0.9-round1.json`。

通过项目：CSS 资源读取、菜单注册、PDF 工具栏按钮、按钮点击打开阅读视图、段落解析、主图图注识别、子图引用归并主图、PDF 画布渲染、翻译设置对话框和两种服务选项、整图框选对话框、保存坐标后的裁剪渲染与坐标持久化、左右布局尺寸、返回 PDF、菜单重新打开、卸载时移除按钮与菜单。

修复的真实问题：安装包内 CSS 必须通过 `getResourceAsync` 读取；读取 PDF.js 跨窗口页面对象需正确处理 Xray 包装，传入参数需 cloneInto；文本数组转为本地普通数据再运行回调。

边界：headless DOM/布局测试不等于人工视觉核对。裁剪保存通过程序设置坐标验证，未验证鼠标拖动全过程。未调用真实收费 API、未验证用户已有插件之间的兼容性、扫描 PDF 或复杂多栏期刊的解析准确性。完整 Figure 首次仍需要手工框选，不能声称全自动提图已完成。
