# cache/

提示词缓存：分层布局、运行时观测、统计和设置界面。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `cache/20036_layout_engine.js`
- `cache/20231_runtime_and_observation.js`
- `cache/20479_settings_statistics_and_import.js`

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `loreEditor`（包装）：`app/04000_settings_archive_and_models.js` → `cache/20479_settings_statistics_and_import.js`。
- `showCacheBreakdown`（包装）：`app/08011_continuation_and_cache_ui.js` → `cache/20479_settings_statistics_and_import.js`。
- `companionRequestMessages`（包装）：`companion/11659_memory_weight.js` → `cache/20231_runtime_and_observation.js` → `tavern/regex/21056_prompt_worker_integration.js`。
- `tavernAssembleRPV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `cache/20231_runtime_and_observation.js`。
- `tavernRetrievedV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `cache/20231_runtime_and_observation.js`。
- `tavernRenderRoleV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `mvu/16641_lifecycle.js` → `scripts/18161_permission_and_settings.js` → `mvu/19164_auxiliary_requests_and_ui.js` → `cache/20479_settings_statistics_and_import.js` → `ui/21108_status_and_reference_images.js`。
- `tavernRenderGlobalV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `scripts/18161_permission_and_settings.js` → `cache/20479_settings_statistics_and_import.js`。
