# app/

主程序：共享状态、聊天流程、状态追踪器、骰子和世界运行时、设置、角色工作区。
这些片段都在同一个主 IIFE 里。后面的片段会给前面的函数再包一层，所以拼接顺序有意义。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `app/role_draft.js`
- `app/role_commit.js`
- `app/role_editors.js`
- `app/02363_context_window.js`
- `app/02506_tracker_engine.js`
- `app/03434_state_chat_and_generation.js`
- `app/04000_settings_archive_and_models.js`（含冻结区）
- `app/04113_automatic_backup.js`
- `app/04432_od_tracker_runtime.js`
- `app/persona_profiles.js`（用户人设迁移、档案编辑、角色与对话选择、请求拼接）
- `app/04799_continuity_and_cloud_state.js`
- `app/05419_role_workspace.js`
- `app/05953_world_runtime.js`
- `app/06129_reply_versions_and_world_helpers.js`
- `app/06346_dice_actors_and_settlement.js`
- `app/07117_npc_clocks_and_author_ui.js`
- `app/08011_continuation_and_cache_ui.js`
- `app/08200_drafts_and_cloud_card_ui.js`
- `app/role_merge.js`
- `app/builtin_restore.js`
- `app/chat_selection_boundary.js`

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
- `renderSettings`（包装）：`app/04000_settings_archive_and_models.js` → `ui/19777_presentation_layout.js` → `providers/20723_routing_settings.js`。
- `renderAuxModel`（包装）：`app/04000_settings_archive_and_models.js` → `content/09652_imports.js`。
- `renderModelPreset`（包装）：`app/04000_settings_archive_and_models.js` → `ui/21291_model_region_hints.js`。实际初始化顺序受函数提升影响，改之前先读这一段代码。
- `renderSetup`（包装）：`app/04000_settings_archive_and_models.js` → `ui/21291_model_region_hints.js`。
- `loreEditor`（包装）：`app/04000_settings_archive_and_models.js` → `cache/20479_settings_statistics_and_import.js`。
- `renderPersona`（包装）：`app/persona_profiles.js` → `ui/19777_presentation_layout.js`。
- `wsShell`（包装）：`app/05419_role_workspace.js` → `scripts/17909_adapter_and_hooks.js`。
- `window.__mizukiPinRearmV0281`（重新定义）：`app/05419_role_workspace.js` → `ui/19777_presentation_layout.js`。
- `wsShowChat`（包装）：`app/05419_role_workspace.js` → `ui/19777_presentation_layout.js`。
- `wsNewChat`（包装）：`app/05419_role_workspace.js` → `cloud/20775_stub_restore_and_hide.js`。
- `renderReplyUsage`（包装）：`app/08011_continuation_and_cache_ui.js` → `providers/20723_routing_settings.js`。
- `showCacheBreakdown`（包装）：`app/08011_continuation_and_cache_ui.js` → `cache/20479_settings_statistics_and_import.js`。
