# mvu/

MVU 变量：数据解释、生命周期、事务、回放、辅助请求和界面。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `mvu/16006_data_interpreter.js`
- `mvu/16641_lifecycle.js`
- `mvu/18916_transactions.js`
- `mvu/19013_archive_and_replay.js`
- `mvu/19164_auxiliary_requests_and_ui.js`

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `persistChat`（包装）：`app/03434_state_chat_and_generation.js` → `scripts/18697_shared_host.js` → `mvu/19013_archive_and_replay.js`。
- `promptMessages`（包装）：`app/03434_state_chat_and_generation.js` → `tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js` → `scripts/17909_adapter_and_hooks.js`。
- `catalogFor`（包装）：`companion/08515_memory_core.js` → `mvu/16641_lifecycle.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `selectedMemories`（包装）：`companion/08515_memory_core.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `stableCardData`（包装）：`content/09652_imports.js` → `mvu/16641_lifecycle.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `splitMessageMenuV024`（包装）：`display/14073_windowed_chat_and_message_actions.js` → `mvu/16641_lifecycle.js`。
- `addMessageCommonV024`（包装）：`display/14073_windowed_chat_and_message_actions.js` → `mvu/16641_lifecycle.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `tavernMacroAllowedV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js`。
- `tavernMacroContextV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js`。
- `tavernActiveV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js`。
- `tavernWorldEntriesV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `tavernVariableCheckpointV025`（包装）：`tavern/assembly/15377_runtime_and_prompt.js` → `mvu/16641_lifecycle.js`。
- `tavernRenderRoleV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `mvu/16641_lifecycle.js` → `scripts/18161_permission_and_settings.js` → `mvu/19164_auxiliary_requests_and_ui.js` → `cache/20479_settings_statistics_and_import.js` → `ui/21108_status_and_reference_images.js`。
- `tavernViewVariablesV025`（包装）：`tavern/settings/15730_editors_and_flags.js` → `mvu/16641_lifecycle.js`。
- `mvuStateFieldsV026`（重新定义）：`mvu/16641_lifecycle.js` → `mvu/19013_archive_and_replay.js`。
- `mvuReplaceStateFieldsV026`（重新定义）：`mvu/16641_lifecycle.js` → `mvu/19013_archive_and_replay.js`。
- `mvuApplyStateUpdatesV026`（包装）：`mvu/16641_lifecycle.js` → `mvu/19013_archive_and_replay.js`。
- `mvuContinueV026`（包装）：`mvu/16641_lifecycle.js` → `mvu/19013_archive_and_replay.js`。
- `mvuReplayAfterHistoryV026`（重新定义）：`mvu/16641_lifecycle.js` → `mvu/19013_archive_and_replay.js`。
- `tavernPrepareRoleV027`（包装）：`tavern/settings/18334_hub_and_defaults.js` → `scripts/18697_shared_host.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `mvuReplayMessageV028`（包装）：`mvu/19013_archive_and_replay.js`（同一个片段里包了不止一次）。
