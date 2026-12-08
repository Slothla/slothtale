# 参与开发

欢迎提 issue 和 PR。源码怎么组织，先看 ARCHITECTURE.md。

## 准备

安装 Python 3.10+ 和 Node.js 22+。在仓库根目录运行 README 的两条构建命令，然后运行：

```sh
python3 tools/verify_source.py
python3 dev/regression/run-open.py --profile public --suite node
python3 dev/regression/run-open.py --profile local --suite node
python3 tools/test_open_verify.py
python3 tools/test_refresh_manifest.py
python3 tools/test_scan_open.py
python3 tools/test_open_package.py
```

隐私扫描要对"已提交的文件"运行，做法和 CI 一样：先把 HEAD 导出到临时目录再扫描（直接扫工作目录会把 `.git/`、`build/` 和测试报告一起扫进去而报错）：

```sh
scan_dir="$(mktemp -d)"
git archive HEAD | tar -x -C "$scan_dir"
python3 tools/scan_open.py "$scan_dir" --generic-only
```

本地运行浏览器套件需要 Python Playwright、Pillow 和 Chromium。在独立虚拟环境中安装 `python -m pip install -r dev/regression/requirements-browser.txt`，再运行 `python -m playwright install --with-deps chromium`。关闭使用 18771 端口的启动器，然后逐档执行 `python dev/regression/run-open.py --profile public --suite browser` 和对应的 `--profile local`。测试以 headless 运行，使用临时浏览器上下文。默认 CI 只运行构建、源码校验、校验器和打包工具的对照测试、Node 测试和通用扫描。

## 规则

规则分两组。A 组人人都要守。B 组只在你想和别人互通时才需要守。

### A 安全底线

- **卡片脚本和插件只在沙箱里运行。** iframe 只给 `allow-scripts`，不给同源权限。消息带令牌。权限按能力单独给。卡片里的 HTML 走 SafeHTML。
- **API 密钥不进 Worker，不进任何后端，也不提交进仓库。** 测试里只用假密钥。
- **改 Worker、D1 或同步协议之前，先写说明。** 开一个 issue，或在 PR 描述里写清楚：改什么、为什么、旧数据怎么办。

另外，请不要提交真实聊天记录、私人角色卡或带个人信息的截图。测试资料用仓库里的合成卡（`dev/regression/测试卡/`）。

### B 兼容约定

下面每一条，**只有想和别人的卡、存档、插件互通时才需要守**。只是自己改着玩的分支可以不管。想把改动合回本仓库，就请守住。

- **卡片导出扩展键 `mizuki_smallpack_v06`**：暂时保持。以后改名时，新旧两个键都要能读。（只有想和别人的卡互通时才需要守。）
- **兼容 OD 的字段不改名**，比如状态追踪器的 `ourdreamTracker: 1`。（只有想和别人的卡、存档互通时才需要守。）
- **给卡片脚本和插件用的接口名**，如 `Mizuki.*`、`mizuki-tavern-helper`：暂时保持。以后改名时，保留旧名作别名。（只有想和别人的卡、插件互通时才需要守。）
- **同步数据格式和云端表结构**：要改先写说明，并带上迁移步骤。（只有想和别人的存档、已部署的站点互通时才需要守。）

## 改代码的流程

顺序是：改片段 → 刷新清单 → 校验 → 跑测试。

```sh
# 1. 改 src/ 下的片段（新片段见下面"加新片段"）

# 2. 刷新清单：重算每个片段的行号、字节数和哈希
python3 tools/refresh_manifest.py

# 3. 校验
python3 tools/verify_source.py

# 4. 重新构建，跑测试（构建目录必须是空的，所以先删旧的 build/）
rm -rf build
python3 tools/assemble.py --profile public
python3 tools/assemble.py --profile local
python3 dev/regression/run-open.py --profile public --suite node
python3 dev/regression/run-open.py --profile local --suite node
```

不刷新清单，第 3 步会报 `Manifest mismatch`。改了 `tools/` 下的工具，再跑一遍上面"准备"里的四个 `tools/test_*.py`。

### 加新片段

把文件放进 `src/` 下合适的目录，以换行结尾，然后登记到清单里。冒号后面写"排在它前面的那个已有片段"：

```sh
python3 tools/refresh_manifest.py --insert app/my_feature.js:app/08200_drafts_and_cloud_card_ui.js
```

工具会同时更新 `src/manifest.json` 和 `src/profiles/` 下的两份片段列表。`cloud/` 和 `sync/` 下的片段只进 public 构建。

### 冻结区

清单里登记了一批"冻结区"，这些区块按字节校验。它们是什么、为什么有，见 ARCHITECTURE.md。

- 只在冻结区的上方或下方加减行：照常刷新就行。工具会重新定位，输出里会有 `protected range moved`。
- 改了冻结区里面的内容：刷新工具会停下来提示。确认要改，就这样做：

```sh
python3 tools/refresh_manifest.py --update-protected
```

工具最后一行会打印新的签名。把它填进 `tools/verify_source.py` 的 `FROZEN = '…'`，再跑校验。如果区块的行数变了，先在 `src/manifest.json` 里把这一段的 `start_line` / `end_line` 改对，再运行上面的命令。

**这些区块改动请在 PR 里说明原因**：改了哪一段、为什么要改、怎么验证没坏。

## 提交 PR

1. Fork 本仓库，在自己的分支上改。
2. 按上面的流程刷新清单、校验、跑测试。
3. 向 `main` 提 PR。描述里写清楚：改了什么、为什么、跑了哪些测试。
4. 维护者审核后合并。`main` 需要 CI 通过才能合并。

CI 会做这些事：通用扫描、两档构建、源码校验、工具的对照测试、两档 Node 测试。本地先跑一遍能省不少来回。

碰到下面的情况，请在 PR 里多写几句：

- 改了冻结区：说明原因。
- 改了 Worker、D1 或同步协议：附上说明和迁移步骤。
- 改了 B 组里的名字或格式：说明旧的卡、存档、插件怎么继续用。
