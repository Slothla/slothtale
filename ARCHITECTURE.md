# 架构说明

这份文档讲源码怎么组织、怎么拼成成品、想改东西去哪里找。动手流程见 CONTRIBUTING.md。

## 一句话

SlothTale 的成品是**一个 HTML 文件**。源码把这个文件切成很多小片段，放在 `src/` 里。构建就是按清单把片段首尾相接，不做打包、压缩或转译。

## 片段和清单

- `src/` 下每个 `.js` / `.html` 文件是一个片段。片段是成品里连续的一段，单独拿出来不一定是完整的代码。
- `src/manifest.json` 记录所有片段的拼接顺序，还有每个片段的行号、字节数和 SHA-256。
- `src/profiles/public.json` 和 `src/profiles/local.json` 列出两种构建各用哪些片段。
- 有些片段名带数字前缀（如 `app/02363_context_window.js`）。数字是它在最早那个单文件里的起始行号，现在只当名字用。新片段不用带数字。
- 每个目录有一份 `README.md`，写这个目录放什么、有哪些片段。

改了片段之后，清单里的行号和哈希要跟着变。用 `tools/refresh_manifest.py` 重算，不用手改。

## 两种构建

```sh
python3 tools/assemble.py --profile public   # 输出到 build/public/
python3 tools/assemble.py --profile local    # 输出到 build/local/
```

| 构建 | 内容 |
|---|---|
| local | 纯本地。不含 `src/cloud/` 和 `src/sync/` 的片段，没有任何同步功能。只用于测试和校验，不打成下载包。 |
| public | 带同步。多了 `src/cloud/`、`src/sync/`，还会带上站点 Worker 和部署模板。 |

两种构建共用同一份源码。只在一种构建里出现的代码用条件标记包起来：

```js
/*@if:site*/ 带同步的构建用这段 /*@else*/ local 构建用这段 /*@endif*/
```

HTML 里写成 `<!--@if:site-->…<!--@else-->…<!--@endif-->`。标记不能嵌套。`tools/assemble.py` 在拼接时选其中一段。

## 两个下载包

`tools/package_release.py` 把 public 构建打成两个 ZIP：

| 下载包 | 文件名 | 说明 |
|---|---|---|
| client（客户端） | `SlothTale-版本号-client.zip` | 页面、沙箱页、`_headers`、插件、启动器、示范卡、使用说明。在本机启动。不绑定 GitHub 时数据只在本机浏览器；绑定自己的 GitHub 私有仓库后可以跨设备同步。 |
| site（自部署站点） | `SlothTale-版本号-site.zip` | 自部署用：页面加上 Worker、数据库结构和部署说明。 |

两个包用的是同一份 public 构建的页面。local 构建不打包，但照常构建、校验和测试。每个包必须有哪些文件，登记在 `packaging/release-requirements.json`。

## 成品里有什么

除了主页面 `index.html`，构建还会放进：

- `sandbox-v026.html`：沙箱加载页，原样复制自 `src/sandbox-v026.html`。
- `plugins/`：随包插件，原样复制自 `plugins-v026/`。
- public 构建另有 `worker.mjs`（来自 `src/site/worker.mjs`）和 `site-template/` 里的部署文件。

## 主页面的结构

按清单顺序，主页面大致是：

1. `shell/`：文档头、样式块、页面骨架和对话框。
2. `data/`：内置示范卡的 JSON。
3. 三个独立的 script：`store/`（存储）、`providers/`（模型请求）、`content/`（卡片和消息编解码）。
4. 主程序 script。`entry/` 打开一个大的立即执行函数（主 IIFE），后面绝大部分片段都在它里面，最后由 `entry/` 关上。
5. 结尾：PDF 引擎数据和收尾的对话框。

主 IIFE 里所有片段共用一个作用域。片段之间不用 import，直接用前面片段定义的函数和变量。所以**顺序有意义**。

### 包装链

很多功能不是改原函数，而是在后面的片段里把它“包一层”：先留住旧函数，再定义一个同名的新函数，里面调用旧的。比如 `renderChat` 先在 `app/` 定义，之后被 `scripts/`、`ui/` 各包一次。

包装的大致先后（也就是片段的大致先后）：

`core/`、`app/`（基础功能）→ `companion/`（陪伴记忆）→ `tavern/`（酒馆兼容）→ `mvu/`（变量）→ `sandbox/`、`scripts/`（脚本）→ `display/`、`ui/`（显示和界面）→ `cache/`（缓存）→ `cloud/`、`sync/`（同步的收尾挂载）

各目录的 README 里有“包装链”一节，列出具体哪个函数经过哪些片段。改一个被包装的函数之前，先看整条链。

## 目录速查

| 想找 | 去哪里 |
|---|---|
| 聊天流程、状态追踪器、骰子、设置、角色工作区 | `src/app/` |
| 角色工坊（建卡、导出） | `src/workshop/`、`src/core/role_fields.js` |
| 存储（浏览器 IndexedDB） | `src/store/00901_indexeddb.js` |
| 模型请求和用量 | `src/providers/` |
| 导入角色卡、OD 格式卡包、聊天记录 | `src/content/` |
| 长期陪伴的记忆 | `src/companion/` |
| 酒馆兼容：宏、正则、世界书 | `src/tavern/` |
| MVU 变量 | `src/mvu/` |
| 沙箱 | `src/sandbox/`、`src/sandbox-v026.html` |
| 脚本宿主和授权 | `src/scripts/` |
| SafeHTML 和聊天显示 | `src/display/` |
| 提示词缓存 | `src/cache/` |
| 同步层（适配器：自部署站点、GitHub） | `src/sync/` |
| 同步的业务逻辑和界面 | `src/cloud/` |
| 站点 Worker 和部署模板 | `src/site/worker.mjs`、`site-template/` |
| 本机启动器 | `packaging/launcher/` |
| 测试 | `dev/regression/`、`dev/cloud-tests/` |

`dev/` 下还有一些 `.js` 文件（如 `dev/script-sandbox-v0291.js`）。它们是测试直接加载的独立模块副本，不参与构建。

## 沙箱

角色卡里的脚本和插件不在主页面里运行。主页面开一个 iframe，只给 `allow-scripts`，不给同源权限，脚本在里面跑。两边用带令牌的消息通信。发送、生成、改历史、联网这些能力要单独授权。卡片里的 HTML 经过 SafeHTML 过滤后才显示。

这是安全底线。成品里的沙箱整块（`src/sandbox/` 的片段，加上夹在中间的两个 `src/vendor/` 片段）要包含和 `dev/script-sandbox-v0291.js` 逐字节一致的内容，校验器会查。

## 冻结区

清单的 `protected_ranges` 登记了 56 段“冻结区”。每段记着文件、行号和 SHA-256。`tools/verify_source.py` 会逐段核对，还会核对整份登记表的签名（脚本里的 `FROZEN`）。

为什么有冻结区：这个项目是从一个很大的单文件拆出来的。有些区块只要差一个字节，别处就可能悄悄坏掉，而且不容易被测试发现。主要是这几类：

- 沙箱整块，以及会被转成字符串送进 iframe 的函数。
- 第三方代码（`src/vendor/`）和内嵌数据（内置示范卡、PDF 引擎）。
- 原有的样式片段。样式的先后顺序会影响层叠结果。
- 主 IIFE 的开头结尾、功能开关，和少数被别处按原文匹配的代码行。

冻结区不是禁区。它的作用是让这些区块的改动变成“有意的”：

- 冻结区上方或下方加减行：没问题。刷新工具会按内容重新定位，签名不变。
- 改冻结区里面的内容：可以，但要用 `--update-protected` 刷新，把新签名写进 `tools/verify_source.py`，并在 PR 里说明原因。

## 校验和测试

- `tools/verify_source.py`：清单和文件是否一致、冻结区、两种构建能否重复构建出相同结果、沙箱是否一致、成品里的脚本能否通过语法检查。
- `dev/regression/run-open.py`：Node 测试和浏览器测试，按构建分别运行。
- `tools/scan_open.py`：检查提交的文件里有没有密钥、邮箱、个人路径这类不该公开的内容。

## 想加功能，一般改哪里

- **改已有行为**：先在“目录速查”里找到片段。如果目标函数在包装链上，找链上合适的那一环来改。
- **加一块新功能**：新建一个片段，放进合适的目录，用 `python3 tools/refresh_manifest.py --insert 新片段:它前面那个已有片段` 登记。新片段要排在它用到的函数之后、主 IIFE 关闭之前。
- **加样式**：新建一个样式片段，排在已有样式片段之后。不用改原有样式片段。
- **只给带同步的构建加东西**：放进 `src/cloud/` 或 `src/sync/`，或者用 `@if:site` 标记。local 构建里不能出现同步相关的代码，校验器会查。
- **改 Worker、数据库结构或同步协议**：先写说明，见 CONTRIBUTING.md 的规则一节。
- **加随包文件**（许可证、插件、启动器、示范卡）：同时登记到 `packaging/release-requirements.json`。
