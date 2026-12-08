# ui/

界面：外观、布局、状态面板、参考图和模型地区提示。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `ui/19405_appearance_guard.js`
- `ui/19777_presentation_layout.js`（含冻结区）
- `ui/21108_status_and_reference_images.js`（含冻结区）
- `ui/21291_model_region_hints.js`

标了“含冻结区”的片段里有按字节校验的区块。改动这些区块请在 PR 里说明原因。冻结区的说明见仓库根目录的 ARCHITECTURE.md。

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `renderChat`（包装）：`app/03434_state_chat_and_generation.js` → `scripts/17909_adapter_and_hooks.js` → `ui/19777_presentation_layout.js`。
- `renderSettings`（包装）：`app/04000_settings_archive_and_models.js` → `ui/19777_presentation_layout.js` → `providers/20723_routing_settings.js`。
- `renderModelPreset`（包装）：`app/04000_settings_archive_and_models.js` → `ui/21291_model_region_hints.js`。实际初始化顺序受函数提升影响，改之前先读这一段代码。
- `renderSetup`（包装）：`app/04000_settings_archive_and_models.js` → `ui/21291_model_region_hints.js`。
- `renderPersona`（包装）：`app/04432_od_tracker_runtime.js` → `ui/19777_presentation_layout.js`。
- `window.__mizukiPinRearmV0281`（重新定义）：`app/05419_role_workspace.js` → `ui/19777_presentation_layout.js`。
- `wsShowChat`（包装）：`app/05419_role_workspace.js` → `ui/19777_presentation_layout.js`。
- `tavernRenderRoleV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `mvu/16641_lifecycle.js` → `scripts/18161_permission_and_settings.js` → `mvu/19164_auxiliary_requests_and_ui.js` → `cache/20479_settings_statistics_and_import.js` → `ui/21108_status_and_reference_images.js`。
- `tavernMarkStatusPanelV028`（包装）：`ui/19777_presentation_layout.js` → `ui/21108_status_and_reference_images.js`。
- `layoutStatusPanelsV028`（重新定义）：`ui/19777_presentation_layout.js` → `ui/21108_status_and_reference_images.js`。
