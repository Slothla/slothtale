# scripts/

脚本宿主：适配器、脚本授权和设置、共享宿主、事件和队列钩子。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `scripts/17909_adapter_and_hooks.js`（含冻结区）
- `scripts/18161_permission_and_settings.js`（含冻结区）
- `scripts/18697_shared_host.js`
- `scripts/21262_mirror_coalescing.js`

标了“含冻结区”的片段里有按字节校验的区块。改动这些区块请在 PR 里说明原因。冻结区的说明见仓库根目录的 ARCHITECTURE.md。

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `persistChat`（包装）：`app/03434_state_chat_and_generation.js` → `scripts/18697_shared_host.js` → `mvu/19013_archive_and_replay.js`。
- `renderChat`（包装）：`app/03434_state_chat_and_generation.js` → `scripts/17909_adapter_and_hooks.js` → `ui/19777_presentation_layout.js`。
- `renderAll`（包装）：`app/03434_state_chat_and_generation.js` → `scripts/17909_adapter_and_hooks.js`。
- `promptMessages`（包装）：`app/03434_state_chat_and_generation.js` → `tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js` → `scripts/17909_adapter_and_hooks.js`。
- `deleteFromMessage`（包装）：`app/03434_state_chat_and_generation.js` → `scripts/17909_adapter_and_hooks.js`。
- `generate`（包装）：`app/03434_state_chat_and_generation.js` → `scripts/17909_adapter_and_hooks.js`。
- `fullBackup`（包装）：`app/03434_state_chat_and_generation.js` → `scripts/17909_adapter_and_hooks.js`。
- `wsShell`（包装）：`app/05419_role_workspace.js` → `scripts/17909_adapter_and_hooks.js`。
- `renderCompanionAssembly`（包装）：`companion/12962_prompt_assembly.js` → `scripts/18161_permission_and_settings.js`。
- `tavernBeforeRequestV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `scripts/17909_adapter_and_hooks.js`。
- `tavernApplyCardV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `scripts/17909_adapter_and_hooks.js`。
- `tavernUpdateImportReportV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `scripts/17909_adapter_and_hooks.js`。
- `tavernRenderRoleV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `mvu/16641_lifecycle.js` → `scripts/18161_permission_and_settings.js` → `mvu/19164_auxiliary_requests_and_ui.js` → `cache/20479_settings_statistics_and_import.js` → `ui/21108_status_and_reference_images.js`。
- `tavernRenderGlobalV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `scripts/18161_permission_and_settings.js` → `cache/20479_settings_statistics_and_import.js`。
- `tavernRenderAssemblyV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `scripts/18161_permission_and_settings.js`。
- `window.MizukiTavernImportV025.updateReport`（运行时替换）：`tavern/settings/15730_editors_and_flags.js` → `scripts/17909_adapter_and_hooks.js`。
- `scriptLoadPluginsV026`（包装）：`scripts/17909_adapter_and_hooks.js` → `scripts/18697_shared_host.js`。
- `scriptEmitV026`（包装）：`scripts/17909_adapter_and_hooks.js` → `scripts/18697_shared_host.js`。
- `scriptDispatchV026`（包装）：`scripts/17909_adapter_and_hooks.js` → `scripts/18697_shared_host.js`。
- `scriptDestroyV026`（包装）：`scripts/17909_adapter_and_hooks.js` → `scripts/18697_shared_host.js`。
- `scriptReconcileV026`（包装）：`scripts/17909_adapter_and_hooks.js` → `scripts/18697_shared_host.js`。
- `scriptReportV026`（包装）：`scripts/17909_adapter_and_hooks.js` → `scripts/18697_shared_host.js`。
- `tavernInstallDefaultsV027`（重新定义）：`tavern/settings/18334_hub_and_defaults.js` → `scripts/18697_shared_host.js`。
- `tavernPrepareRoleV027`（包装）：`tavern/settings/18334_hub_and_defaults.js` → `scripts/18697_shared_host.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `tavernRenderRoleTabV027`（包装）：`tavern/settings/18334_hub_and_defaults.js` → `scripts/18697_shared_host.js`。
