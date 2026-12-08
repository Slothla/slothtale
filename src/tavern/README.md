# tavern/

酒馆兼容：宏、正则、世界书、提示词拼装和设置界面。
子目录里的片段也按清单顺序拼接。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `tavern/macros/14209_engine.js`
- `tavern/regex/14587_factory_prefix_and_sync.js`
- `tavern/regex/14792_worker_source.js`（含冻结区）
- `tavern/regex/14793_worker_and_factory_tail.js`
- `tavern/worldbook/15000_engine_and_rules.js`
- `tavern/assembly/15377_runtime_and_prompt.js`
- `tavern/settings/15730_editors_and_flags.js`（含冻结区）
- `tavern/settings/18334_hub_and_defaults.js`
- `tavern/worldbook/18433_budget_and_display_helpers.js`
- `tavern/regex/21056_prompt_worker_integration.js`

标了“含冻结区”的片段里有按字节校验的区块。改动这些区块请在 PR 里说明原因。冻结区的说明见仓库根目录的 ARCHITECTURE.md。

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `promptMessages`（包装）：`app/03434_state_chat_and_generation.js` → `tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js` → `scripts/17909_adapter_and_hooks.js`。
- `librarianPack`（包装）：`companion/08515_memory_core.js` → `tavern/assembly/15377_runtime_and_prompt.js`。
- `companionRequestMessages`（包装）：`companion/11659_memory_weight.js` → `cache/20231_runtime_and_observation.js` → `tavern/regex/21056_prompt_worker_integration.js`。
- `tavernMacroAllowedV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js`。
- `tavernMacroContextV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js`。
- `tavernActiveV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js`。
- `tavernDiagnosticsV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `display/19292_async_render.js`。
- `tavernWorldEntriesV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `tavernAssembleRPV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `cache/20231_runtime_and_observation.js`。
- `tavernBeforeRequestV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `scripts/17909_adapter_and_hooks.js`。
- `tavernRetrievedV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `cache/20231_runtime_and_observation.js`。
- `tavernApplyCardV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `scripts/17909_adapter_and_hooks.js`。
- `tavernUpdateImportReportV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `scripts/17909_adapter_and_hooks.js`。
- `tavernVariableCheckpointV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js`。
- `tavernRenderRoleV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `mvu/16641_lifecycle.js` → `scripts/18161_permission_and_settings.js` → `mvu/19164_auxiliary_requests_and_ui.js` → `cache/20479_settings_statistics_and_import.js` → `ui/21108_status_and_reference_images.js`。
- `tavernRenderGlobalV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `scripts/18161_permission_and_settings.js` → `cache/20479_settings_statistics_and_import.js`。
- `tavernViewVariablesV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `mvu/16641_lifecycle.js`。
- `tavernRenderAssemblyV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `scripts/18161_permission_and_settings.js`。
- `window.MizukiTavernImportV025.updateReport`（运行时替换）：`tavern/settings/15730_editors_and_flags.js` → `scripts/17909_adapter_and_hooks.js`。
- `tavernInstallDefaultsV027`（重新定义）：`tavern/settings/18334_hub_and_defaults.js` → `scripts/18697_shared_host.js`。
- `tavernPrepareRoleV027`（包装）：`tavern/settings/18334_hub_and_defaults.js` → `scripts/18697_shared_host.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `tavernRenderRoleTabV027`（包装）：`tavern/settings/18334_hub_and_defaults.js` → `scripts/18697_shared_host.js`。
