# shell/

HTML 骨架：文档头、样式块、对话框和 script 分隔标签。
有些片段以 CSS 开头，或以没闭合的标签结尾。单独打开不是完整的 HTML。
原有的样式片段是冻结区。加新样式时，放进新的样式片段、排在已有样式之后会更省事。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `shell/00001_document_head.html`（含冻结区）
- `shell/00010_style_00.html`（含冻结区）
- `shell/00317_style_01.html`（含冻结区）
- `shell/00327_style_02.html`（含冻结区）
- `shell/00333_style_03.html`（含冻结区）
- `shell/00353_style_04.html`（含冻结区）
- `shell/00360_style_05.html`（含冻结区）
- `shell/00379_head_icons.html`（含冻结区）
- `shell/00425_style_06.html`（含冻结区）
- `shell/00436_style_07.html`（含冻结区）
- `shell/00457_style_08.html`（含冻结区）
- `shell/00468_style_09.html`（含冻结区）
- `shell/00477_style_10.html`（含冻结区）
- `shell/00494_style_11.html`（含冻结区）
- `shell/00500_style_12.html`（含冻结区）
- `shell/00532_style_13.html`（含冻结区）
- `shell/00543_style_14.html`（含冻结区）
- `shell/00553_style_15.html`（含冻结区）
- `shell/00564_style_16.html`（含冻结区）
- `shell/00568_style_17.html`（含冻结区）
- `shell/00577_style_18.html`（含冻结区）
- `shell/00590_style_19.html`（含冻结区）
- `shell/00608_style_20.html`（含冻结区）
- `shell/00609_style_21.html`（含冻结区）
- `shell/00610_style_22.html`（含冻结区）
- `shell/00615_style_23.html`（含冻结区）
- `shell/00626_style_24.html`（含冻结区）
- `shell/00642_style_25.html`（含冻结区）
- `shell/00643_style_v030_fixes.html`
- `shell/00644_style_v030_fixes_b.html`
- `shell/00646_style_v035.html`
- `shell/00647_style_o6.html`
- `shell/00645_body_and_dialogs.html`
- `shell/00900_store_script_open.html`
- `shell/01507_store_to_provider_script.html`
- `shell/02064_provider_to_content_script.html`
- `shell/02359_content_to_main_script.html`
- `shell/21321_main_script_close_and_dialog.html`
- `shell/21333_postlude_dialogs.html`

标了“含冻结区”的片段里有按字节校验的区块。改动这些区块请在 PR 里说明原因。冻结区的说明见仓库根目录的 ARCHITECTURE.md。
