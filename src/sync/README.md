# sync/

同步传输层。只有带同步的 public 构建包含这个目录，local 构建不含。

## 各文件

- `host.js`：发送同步内容前先序列化，拦下混进正文的本机凭据；给云端错误提示遮盖密钥。
- `cloudflare.js`：自部署站点的适配器。提供聊天、角色卡和记忆档案的列表、读取、保存和删除。每次请求都调用当前的 `mzApi`。
- `github.js`：GitHub 私有仓库的适配器。
- `github_binding.js`、`github_recovery.js`、`github_ui.js`：GitHub 同步的绑定、恢复和设置界面。令牌只留在本机。
- 拼接顺序是宿主、适配器，然后才是 `cloud/04869_account_sync_workspace.js`。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `sync/host.js`
- `sync/cloudflare.js`
- `sync/github.js`
- `sync/github_binding.js`
- `sync/github_recovery.js`
- `sync/github_ui.js`
