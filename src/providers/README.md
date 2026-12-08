# providers/

模型请求、用量统计、缓存传输和路由设置。
API 密钥只从浏览器直接发给用户选的服务商。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `providers/01509_api_transport_and_usage.js`
- `providers/20723_routing_settings.js`

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `renderSettings`（包装）：`app/04000_settings_archive_and_models.js` → `ui/19777_presentation_layout.js` → `providers/20723_routing_settings.js`。
- `renderReplyUsage`（包装）：`app/08011_continuation_and_cache_ui.js` → `providers/20723_routing_settings.js`。
