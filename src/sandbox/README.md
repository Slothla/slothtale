# sandbox/

脚本沙箱：共享工厂、序列化进 iframe 的引导代码、宿主和子页面之间的消息通道、CSP。
卡片脚本和插件只在这里运行：iframe 只给 `allow-scripts`，不给同源；消息带令牌；权限按能力给。
整个目录按字节校验。拼出来的沙箱整块（连同夹在中间的 `vendor/` 片段）要包含和 `dev/script-sandbox-v0291.js` 逐字节一致的内容。不要格式化。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `sandbox/16924_factory_open.js`（含冻结区）
- `sandbox/16937_classify_mvu_bundle.js`（含冻结区）
- `sandbox/16945_shared_core.js`（含冻结区）
- `sandbox/17119_module_loader.js`（含冻结区）
- `sandbox/17220_mvu_schema.js`（含冻结区）
- `sandbox/17250_host_contract_and_helpers.js`（含冻结区）
- `sandbox/17401_serialized_bootstrap.js`（含冻结区）
- `sandbox/17650_host_create_and_factory_close.js`（含冻结区）

标了“含冻结区”的片段里有按字节校验的区块。改动这些区块请在 PR 里说明原因。冻结区的说明见仓库根目录的 ARCHITECTURE.md。
