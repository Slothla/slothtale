# Mizuki v0.28.1 独立插件包

本包提供 jQuery 3.7.1、lodash 4.18.1，以及 Mizuki 自行实现的酒馆助手兼容子集。兼容层版本是 **0.28.1**，不是上游助手版本号（也不提供 getTavernHelperVersion，避免冒充上游版本）；没有包含官方助手或第三方角色卡的实现代码。

## 安装和更新

在“设置 → 平台兼容 → 酒馆兼容”导入本 ZIP，或分别导入三个 JavaScript 文件。执行顺序为 jQuery → lodash → 兼容层 → 卡脚本。站点也可在兼容设置点击“一键安装兼容插件”。

自部署时把本目录完整复制到 `public/plugins/`。v0.28 的站点启动、以及回到前台且距离上次检查超过一小时，会读取 `plugins/plugins.json`：只升级已安装且启用的默认插件，先校验 SHA-256。手动停用的插件保持停用，手动导入的自定义替代插件保留；离线或检查失败沿用旧版。不会后台安装缺少的插件。

安装插件不会给予卡发送、生成、改历史、注入提示词或联网权限。这些权限仍分别确认；API Key 不进入沙箱。增强隔离条件未通过时默认静态显示，用户可逐卡明确开启信任模式。信任模式的脚本仍在 `sandbox="allow-scripts"` 的不透明 iframe 中，但浏览器可能无法隔离同线程死循环或阻断所有原生网络旁路，应只对认识来源的卡使用。

| 文件 | 作用 | 许可 |
|---|---|---|
| `jquery-3.7.1.js` | 完整离线 jQuery，提供 `jQuery`、`$` | MIT |
| `lodash-4.18.1.js` | 完整离线 lodash，提供 `_` | MIT |
| `mizuki-tavern-helper.js` | 同步读取镜像、异步受控写入及事件适配 | MIT |
| `plugins.json` | 版本、SHA-256、字节数 | 清单 |
| `dependency-sources.json` / `THIRD_PARTY_NOTICES.txt` | 依赖来源与完整许可证 | 各自原始许可 |

## 同步读取与异步写入

v0.28 在执行卡代码之前推送当前对话的有界镜像。下列接口直接返回普通数字、数组或对象，不是伪造的 thenable；旧的 `await getVariables(...)` 仍能工作。依赖 `.then()` 的脚本应改用显式 Async 扩展。

| 接口 | 返回方式 | 范围或限制 |
|---|---|---|
| `getCurrentMessageId()` | 同步数字 | 当前活跃视图的 0 基楼层；共享运行域无视图时取最新楼。普通后台脚本没有消息绑定时会记录一次提示并退回旧异步行为，最终可能返回无消息错误。 |
| `getLastMessageId()` | 同步数字 | 当前已确认镜像的最后楼层；空对话为 -1。 |
| `getChatMessages(range, options)` | 同步数组 | 最多 200 条正文，消息变量快照默认最近 10 条加当前历史视图；受总字节限制。未覆盖正文或快照抛 `MIRROR_MISS`，不会冒充空变量。保留 Promise 类型 range 参数的旧兼容路径。 |
| `getVariables({type, message_id})` | 同步对象副本 | `chat`、`global`、`message`；消息支持整数、负数、`latest`。不提供其他角色、预设、设置或扩展存储。 |
| `getCurrentMessageIdAsync` / `getLastMessageIdAsync` / `getChatMessagesAsync` / `getVariablesAsync` | Promise | 旧的宿主查询路径；范围仍有上限。需要历史完整变量时按消息单独查询。 |
| `Mvu.getMvuData(options)` | 同步对象副本 | 原生 `Mvu` 在任何插件和卡脚本前已存在；包含 `stat_data`、`display_data`、`delta_data` 等公开变量。 |
| `Mvu.replaceMvuData(data,options)` | Promise | 只能写当前最后一条或公开变量范围；事件事务内只修改候选草稿。 |
| `replaceVariables` / `updateVariablesWith` | Promise | 修改回调在本沙箱内执行；宿主校验 epoch、消息 UUID、视图及变量修订号。竞争更新明确拒绝，不重跑回调副作用。 |
| `insertVariables` / `insertOrAssignVariables` / `deleteVariable` | Promise | 嵌套 JSON 合并或删除；数组整体覆盖/保留依对应 API；禁止原型字段和非 JSON 值。 |
| `getAllVariables()` | Promise | 合并当前公开 global 与 chat 表，chat 优先。 |
| `getCharacter()` / `substitudeMacros()` / `substituteMacros()` | Promise | 当前角色公开字段、只读宏；不暴露 Key、参考照、其他对话。 |

写入顺序是：宿主验证和持久化 → 发布新镜像 → 收到镜像 ACK → 完成写入 Promise。镜像 ACK 失败会记录诊断，不能把已经完成的数据库提交误当作未提交回滚。多个写 RPC 在同一对话中排队，历史修改在快照保存后再次校验 UUID 和修订号。

```js
await TavernHelper.ready;
const id = getCurrentMessageId();
const [message] = getChatMessages(id);
const variables = Mvu.getMvuData({type: 'message', message_id: id});
console.info(message.message, variables.delta_data);

await updateVariablesWith(vars => {
  vars.lina_steps = Number(vars.lina_steps || 0) + 1;
});
```

## 共享对象与视图

需要跨界面使用同一对象的卡可在角色的“酒馆兼容”开启“同卡共享运行域”，并在本机确认共享拓扑。一个角色、一段对话拥有一个实际执行文档；不同卡、不同对话不会共享对象。

`initializeGlobal(name,value)` 同步登记真实引用；`await waitGlobalInitialized(name,timeout?)` 返回该引用，同时可以通过同名全局变量访问。支持冻结对象、同步方法、真实回调和注销函数。相同名称重新登记不同对象会报错，须重启运行域；保留名称 `Mvu` 等不能覆盖。可选等待时间为 1–60000 ms，默认 10000 ms。

一次只运行一个视图，默认最新楼；历史楼显示 SafeHTML 快照，点“运行”切换。与酒馆最近三楼都能同时交互的行为有差异。实际 iframe 固定在宿主的稳定 dock 中，不在气泡间 reparent。视图切换清理归属该视图的 DOM、监听器、计时器、rAF、兼容层订阅和旧视图 pending RPC；无法热切换时重建整个共享文档，角色重新从已保存变量恢复。

**已知生命周期限制**：浏览器原生 `async/await` 不提供完整的异步上下文归属追踪。任意第三方代码在 await 之后自行建立的全局闭包或未登记资源，不能保证全量自动清理。所以不保证兼容任意第三方前端。

默认站点插件在共享授权指纹里只记 ID，正常升级不反复要求确认；手动导入插件仍记 SHA。卡脚本、正则、前端文本改变时需要重新确认。

## 消息与命令

| 接口 | 行为 |
|---|---|
| `createChatMessages([{role,message}], {refresh:'affected'})` | 最多追加 20 条 user/assistant 消息，先取得历史修改授权，user 还需发送授权。不能伪造系统、开场白、UUID 或内部字段。追加本身不发模型请求。 |
| `triggerSlash('/pass {{user}}')` | 只读宏替换并返回字符串，不写聊天、不申请付费权限。 |
| `triggerSlash('/trigger')` | 最后一条必须是 user；另行申请生成权限后触发本轮回复。 |
| `setChatMessages` / `deleteChatMessages` | 异步修改正文或删除当前对话消息，历史授权、恢复快照和修订校验照旧。不能修改开场白或伪造消息身份。 |
| `refreshOneMessage(id)` | 只刷新显示，不重复入档、变量解析或发模型请求。 |
| `generate({user_input})` / `generate({})` | 宿主当前对话的可见生成，返回 Promise，等待匹配 requestId 的结果；不提供自定义 API、密钥或任意提示词覆盖。 |
| `injectPrompts(...,{once:true})` | 下一次请求的 D 层 system 文本，单独授权；不插入稳定前缀或历史。 |

原有 `/send`、`/continue`、`/reroll` 等受控命令保留。未知命令报错，不自动变成聊天；带生成的多段命令管道仍拒绝。单个脚本上限 4 MiB，HTML、卡脚本和插件总代码上限 12 MiB；RPC 输入等其他限制没有提高。

## MVU 与事件

`eventOn`、`eventOnce`、`eventMakeFirst/Last` 按注册顺序运行；返回对象的 `stop()` 可注销。宿主的消息、生成、变量事件继续映射为公开事件；自定义 `eventEmit` 只在本运行域内分发，不能伪造宿主或原生 MVU 事件。

原生 MVU 事件按 `0a730cd` 版本的语义实现：

| `Mvu.events` | 实际事件名 | 回调参数 |
|---|---|---|
| `VARIABLE_INITIALIZED` | `mag_variable_initialized` | 变量及初始化上下文，以交付说明的已实现范围为准 |
| `VARIABLE_UPDATE_STARTED` | `mag_variable_update_started` | `(variables)`，只传一个参数 |
| `COMMAND_PARSED` | `mag_command_parsed` | `(variables, commands, message_content)` |
| `SINGLE_VARIABLE_UPDATED` | `mag_variable_updated` | `(stat_data,path,oldValue,newValue)`；二元组旧新值是值本身 |
| `VARIABLE_UPDATE_ENDED` | `mag_variable_update_ended` | `(variables,before)` |
| `BEFORE_MESSAGE_UPDATE` | `mag_before_message_update` | `({variables,message_content})` |

事务监听器可修改草稿；命令和变量仍经宿主白名单验证。事务内不能嵌套生成、联网或改历史；修改正文还受已有历史权限控制。失败或超时按交付说明回退纯 MVU，不把部分结算写入。普通自定义事件错误记日志；MVU 事务监听器错误会向宿主传播。

识别 `cdn.jsdelivr.net`、`fastly.jsdelivr.net`、`testingcf.jsdelivr.net` 上精确 MagVarUpdate 仓库、版本与 `artifact/bundle.js` 路径，可附查询串；脚本 src/fetch 返回原生实现的本地 stub，不下载第二份框架。变量动态 `import()` 不改写，仍受 CSP 限制；不实现 `getLorebookEntries`、完整 MVU/zod、EJS。

## 仍不支持

`generateRaw`、预设/完整提示词/自定义 API、其他角色/其他对话数据、swipes、角色/预设/扩展变量、任意持久注入、全局停止任意生成、完整 EJS/zod/MVU 框架不在这个兼容子集内。旧宿主未提供某接口时明确报错，不返回假的成功。

## 测试覆盖范围

`v028-shared.test.cjs` 和 `v028-shared-host.test.cjs` 是 Node 测试，覆盖同步/异步返回、真引用、MVU 事务、竞争写入、持久化与镜像确认、插件升级；旧插件契约测试保留。`browser_v028_shared.py`、`browser_v028_shared_limits.py` 和来源验证页是浏览器测试，要在真实 Chromium 里运行。

Node 测试不能证明浏览器隔离或界面表现，这两项以浏览器测试为准。真实手机浏览器上的表现没有逐项验证。测试用的合成 Lina-H 卡由 `fixture_v028_shared.py` 生成，含超过 2 MiB 的合成角色脚本、开始/正文/战斗视图和状态变更开关。包内不含真实角色卡。

## 许可证与来源

v0.26 来源记录在 2026-12-03 核对了官方 [JS-Slash-Runner 仓库 LICENSE](https://github.com/N0VI028/JS-Slash-Runner/blob/326fb95b5dad16594e8f39bdafe325ee59fbb64f/LICENSE)，正文为 **PolyForm Noncommercial 1.0.0**。[官方文档](https://n0vi028.github.io/JS-Slash-Runner-Doc/)页脚也链接此许可。仓库 README 中仍有 Aladdin 字样，与实际 LICENSE 不一致；当时按 LICENSE 正文记录。没有把官方助手的实现代码复制到本项目或交付包中，也没有将其文档长段落打包。兼容接口依据公开文档和公开 `.d.ts` 声明，由本项目重新实现。

jQuery 选择 3.7.1 是为常见卡脚本保持 3.x API，并非声称它是最新版本。lodash 固定 4.18.1。两者完整文件直接取自官方 npm 包，先验证 npm 的 SHA-512 integrity，再提取发行文件；加 manifest 之外不修改原始 JS 字节。完整 MIT 许可保存在 `THIRD_PARTY_NOTICES.txt`，来源、tarball hash、原始 JS hash 和插件文件 hash 保存在 `dependency-sources.json` / `plugins.json`。

- [jQuery 3.7.1 官方发布说明](https://blog.jquery.com/2023/08/28/jquery-3-7-1-released-reliable-table-row-dimensions/)
- [jQuery 3.7.1 npm 固定版本元数据](https://registry.npmjs.org/jquery/3.7.1)
- [lodash 4.18.1 npm 固定版本元数据](https://registry.npmjs.org/lodash/4.18.1)
- [变量与作用域](https://n0vi028.github.io/JS-Slash-Runner-Doc/guide/功能详情/变量/变量类型.html)
- [获取消息](https://n0vi028.github.io/JS-Slash-Runner-Doc/guide/功能详情/楼层消息/获取消息.html)
- [事件公开类型](https://github.com/N0VI028/JS-Slash-Runner/blob/326fb95b5dad16594e8f39bdafe325ee59fbb64f/%40types/iframe/event.d.ts)
- [生成接口](https://n0vi028.github.io/JS-Slash-Runner-Doc/guide/功能详情/请求生成.html)
- [注入接口](https://n0vi028.github.io/JS-Slash-Runner-Doc/guide/功能详情/注入提示词.html)

