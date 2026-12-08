# data/

随页面一起发布的数据：内置示范卡 JSON、更新记录、PDF 引擎。
这些文件按字节校验。不要格式化，也不要解析后重新写回。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `data/00898_built_in_card.html`（含冻结区）
- `data/00899_built_in_v2.html`（含冻结区）
- `data/08199_release_changes.js`（含冻结区）
- `data/21332_attachment_pdf_engine.html`（含冻结区）

标了“含冻结区”的片段里有按字节校验的区块。改动这些区块请在 PR 里说明原因。冻结区的说明见仓库根目录的 ARCHITECTURE.md。
