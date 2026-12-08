# companion/

长期陪伴：记忆、检索、权重和提示词拼装。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `companion/08515_memory_core.js`
- `companion/11659_memory_weight.js`（含冻结区）
- `companion/snapshots_and_import.js`
- `companion/12962_prompt_assembly.js`
- `companion/field_settings.js`

标了“含冻结区”的片段里有按字节校验的区块。改动这些区块请在 PR 里说明原因。冻结区的说明见仓库根目录的 ARCHITECTURE.md。

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `catalogFor`（包装）：`companion/08515_memory_core.js` → `mvu/16641_lifecycle.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `librarianPack`（包装）：`companion/08515_memory_core.js` → `tavern/assembly/15377_runtime_and_prompt.js`。
- `selectedMemories`（包装）：`companion/08515_memory_core.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `companionRequestMessages`（包装）：`companion/11659_memory_weight.js` → `cache/20231_runtime_and_observation.js` → `tavern/regex/21056_prompt_worker_integration.js`。
- `renderImportCompanionKinds`（包装）：`companion/11659_memory_weight.js` → `content/19966_import_identity.js`。
- `renderCompanionAssembly`（包装）：`companion/12962_prompt_assembly.js` → `scripts/18161_permission_and_settings.js`。
- `archiveRoleV023`（包装）：`companion/12962_prompt_assembly.js` → `cloud/20775_stub_restore_and_hide.js`。
