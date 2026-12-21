# cloud/

账号范围内的同步：聊天、角色卡、记忆档案、云端卡目录、身份和恢复界面。
只有带同步的 public 构建包含这个目录，local 构建不含。
改同步协议、数据格式或云端表结构之前，请先写说明并带迁移步骤。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `cloud/04869_account_sync_workspace.js`
- `cloud/card_sync.js`
- `cloud/05153_account_sync_continued.js`
- `cloud/persona_sync.js`（用户单独开启后同步人设和云端角色绑定，使用账号私有记录）
- `cloud/chat_capacity.js`
- `cloud/companion_sync.js`
- `cloud/companion_fields.js`
- `cloud/13933_source_identity_and_import_display.js`
- `cloud/card_ui.js`
- `cloud/appearance_protocol.js`
- `cloud/appearance_sync.js`
- `cloud/19458_owned_card_directory.js`
- `cloud/19624_role_identity_and_move.js`
- `cloud/20775_stub_restore_and_hide.js`
- `cloud/install_hooks.js`

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `mzInitCards`（包装）：`cloud/04869_account_sync_workspace.js` → `cloud/20775_stub_restore_and_hide.js`。
- `mzStoreDownloadedCard`（包装）：`cloud/04869_account_sync_workspace.js` → `cloud/20775_stub_restore_and_hide.js`。
- `mzLocalCard`（重新定义）：`cloud/04869_account_sync_workspace.js` → `cloud/20775_stub_restore_and_hide.js`。
- `wsNewChat`（包装）：`app/05419_role_workspace.js` → `cloud/20775_stub_restore_and_hide.js`。
- `archiveRoleV023`（包装）：`companion/12962_prompt_assembly.js` → `cloud/20775_stub_restore_and_hide.js`。
- `cloudSourceBadgeV024`（重新定义）：`cloud/13933_source_identity_and_import_display.js` → `cloud/19624_role_identity_and_move.js`。
- `deleteCloudCardV028`（包装）：`cloud/19458_owned_card_directory.js` → `cloud/20775_stub_restore_and_hide.js`。
