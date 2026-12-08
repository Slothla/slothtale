# display/

显示层：SafeHTML 渲染、窗口化聊天记录、异步渲染和兼容界面。
卡片里的 HTML 都要经过 SafeHTML 才能显示。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `display/03101_safe_html_base.js`
- `display/14073_windowed_chat_and_message_actions.js`（含冻结区）
- `display/14879_tavern_safe_html.js`
- `display/role_writes.js`
- `display/18525_legacy_display_and_compat_ui.js`（含冻结区）
- `display/19292_async_render.js`

标了“含冻结区”的片段里有按字节校验的区块。改动这些区块请在 PR 里说明原因。冻结区的说明见仓库根目录的 ARCHITECTURE.md。

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `splitMessageMenuV024`（包装）：`display/14073_windowed_chat_and_message_actions.js` → `mvu/16641_lifecycle.js`。
- `addMessageCommonV024`（包装）：`display/14073_windowed_chat_and_message_actions.js` → `mvu/16641_lifecycle.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `tavernDiagnosticsV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `display/19292_async_render.js`。
