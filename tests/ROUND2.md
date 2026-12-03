# 第二轮：0.2.0 原生段落、免费翻译及交接规则

## 真实 Zotero 验证

本机 Zotero 10.0.9，在全新的临时 profile/data 中启动，未修改用户正式库。测试最终版本 0.2.0 的核心文件与发行 XPI 一致，测试 bootstrap 仅额外加载验收脚本。进程正常退出（0）。

**24/24 项通过**，机器结果见 `reports/zotero-10.0.9-v0.2.0.json`。包含按钮实际点击、内置阅读模式调用、正文提取、整图关联、设置中三种服务与免费无需密钥、整图坐标保存与渲染、左右布局、返回与卸载。

真实输入是用户正在讨论的已发表公开论文 *Single-cell RNA sequencing reveals the effects of mental stress on mouse mammary tumors and the tumor microenvironment*（2025，14页），仅本地只读复制到临时库，不纳入项目或发给翻译服务。结果为130个内容块、73个正文段落，其中55段超过200字符。逐段文字及段落数量与 Zotero 内置 Reading Mode 一致。原先合成输入不足以证明真实分段质量，本轮增加了该检查。它证明复用成功，不是对原生引擎的人工准确率评估。

## 免费服务

`free-translation.test.cjs` 验证多字节字符分块不超过450字节、不丢Unicode、无需任何密钥、缓存、HTML实体解码和限额停止。真实 MyMemory 请求只发送人工句子 “This study examines cancer cells.”，返回200及“本研究旨在研究癌细胞。”，见 `reports/mymemory-live-0.2.0.json`。不是对真实论文术语翻译质量的验证。

官方文档：

- [MyMemory 接口，最大500 UTF-8字节](https://mymemory.translated.net/doc/spec.php)
- [MyMemory 匿名额度约5,000字符/日](https://mymemory.translated.net/doc/usagelimits.php)
- [Zotero 10 内置 Reading Mode](https://www.zotero.org/blog/zotero-10/)

## 复现与剩余范围

按 README 的单元测试、构建与包检查命令运行，然后执行：

```sh
python3 tests/run_zotero_integration.py --article /path/to/public-paper.pdf
```

该命令需要本机应用可启动；在有沙盒的环境可能需要批准启动应用。真实 PDF 应足够长以覆盖测试的“长段落数>10”检查。测试不偷偷改用户配置、不发论文给外部翻译服务。

尚未验证：人工视觉、鼠标框选全过程、付费AI真实调用和用户正式插件配置共存。整图边界仍需首次人工框选；不是全自动提图版本。内置SDT私有API可能随升级变化。
