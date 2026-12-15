# SlothTale / 树懒物语

**SlothTale / 树懒物语是开源、本地、免费的 AI 角色扮演与长期陪伴客户端。** 数据只存在你的浏览器里，可以用你自己的 GitHub 私有仓库跨设备同步；模型不锁平台，DeepSeek、GPT、Claude 都能接；以前在别处的聊天记录也能导进来接着聊。

**使用须知**：SlothTale 是客户端，本身不提供模型。回复由你连接的模型生成，写什么取决于你选的模型、服务商的规则和你导入的角色卡。请遵守所用服务商的条款（包括年龄要求）和当地法律，只导入你有权使用的资料。角色和故事都是 AI 生成的虚构内容，可能出错，请和现实区分开。

SlothTale 是浏览器里的 AI 角色扮演与长期陪伴客户端。你可以创建角色、管理聊天、导入对话和角色卡，并连接自己选择的模型服务。

**在线使用**：打开 https://slothtale.com 就能用，不用安装。这是静态网站，不替你保存数据：记录在你自己的浏览器里，备份和跨设备同步需要自己操作（下载备份文件，或者绑定自己的 GitHub 私有仓库）。

## 有什么不一样

1. **不锁数据**：纯静态网页客户端，可以完全本地部署；跨设备同步用你自己的 GitHub 私有仓库或自部署站点。没有账号，没有统计，API Key 只在本机。
2. **省钱**：优化了缓存命中，按缓存友好的结构排列提示词，降低 API 花费；每条回复都能看到用量、缓存命中和费用。
3. **陪伴 / RP 双模式**：同时支持人机陪伴（按真实时间长线相处）和角色扮演（兼容酒馆角色卡）。
4. **陪伴，让 Ta 更像 Ta**：一键导入 ChatGPT、DeepSeek 的对话记录，总结成角色卡并整理成长期记忆接着聊；带情绪的长线动态记忆，跨对话记忆（优化中）；用 👍👎 反馈调教口吻；重写时可以加自定义要求，也可以手动改回复；支持联网查询和图片收发。
5. **酒馆兼容**：兼容酒馆 V1/V2 和部分 V3 角色卡，支持世界书、MVU 变量、正则（优化中）和卡片脚本（沙箱运行，优化中）；也能自己建简单格式的角色。
6. **计划中**：把你自己的角色和聊天整理成卡、主动消息、部分模型的可选长时间缓存、直接制卡、复核纠正 OOC。

下载包有两个：

| 下载包 | 文件名 | 适用场景 |
|---|---|---|
| 客户端 | `SlothTale-版本号-client.zip` | 在自己电脑上启动。不绑定 GitHub 时，数据只在本机浏览器里，用导出文件备份。绑定自己的 GitHub 私有仓库后，可以跨设备同步。 |
| 自部署站点 | `SlothTale-版本号-site.zip` | 自部署 Cloudflare Worker，使用自己的 D1、R2 和访问控制，按包内《部署说明》配置。 |

大多数人只需要客户端。

## 启动客户端

完整解压。Windows 双击 `Start_Windows.bat`，macOS 双击 `Start_macOS.command`，Linux 运行 `./start_linux.sh`。后两者需要 Python 3。浏览器使用固定地址 **http://127.0.0.1:18771/**。启动器窗口可以最小化，直接打开 HTML 会影响沙箱。更新前请先在应用内导出备份。

macOS 首次启动若被 Gatekeeper 拦截，确认来源后在访达按住 Control 点按启动器并选择“打开”。较新版本可能需要先尝试打开一次，再到“系统设置 → 隐私与安全性”选择“仍要打开”。若解压丢失执行位，运行 `chmod +x Start_macOS.command`。

## 放到静态网站上用

客户端是一组静态网页文件，不需要服务器程序。除了在本机启动，也可以放到任何支持 https 的静态网站上，例如 GitHub Pages 或 Cloudflare Pages。放上去以后，手机浏览器也能打开。

要上传的是客户端包里的 `index.html`、`sandbox-v026.html`、`_headers` 和 `plugins/` 文件夹。四样放在网站的同一层，保持原来的相对位置。

有两点要先知道：

- **数据按网址分开存。** 浏览器把数据记在网址名下。换了网址，就看不到原来的数据，从本机地址换到网站地址也一样。换之前先下载备份：打开设置，展开“备份与恢复”这一组，再展开里面的“备份与恢复 · 更新前从这里备份”，点“下载全部备份”。到新网址后在同一个位置点“导入备份”。
- **卡片脚本默认要先通过检查。** 默认模式下，运行卡片脚本之前，程序会检查三件事：
  - 沙箱页 `sandbox-v026.html` 的响应里有没有 `Connection-Allowlist: ()` 这个头。
  - 浏览器是否真的拦住了脚本联网。
  - 浏览器能否把脚本隔离运行，脚本卡住时可以单独停掉。

  有一项没通过，卡片就显示静态内容，聊天仍可使用。

  逐卡信任模式是你自己明确开启的例外。开了信任模式的那张卡，在这些检查没通过时仍会运行脚本。说明见客户端包里《使用说明》的常见问题第 13 条，开启时程序也会显示风险说明。

  后两项要靠浏览器本身支持。不支持的浏览器（例如部分手机浏览器）在默认模式下显示静态内容。信任模式仍是你明确开启的例外。

  关于响应头：
  - 程序请求的是和 `index.html` 同一层的 `sandbox-v026`，不带 `.html`，而且不接受重定向。所以这个地址要直接返回 200，并带上 `Connection-Allowlist: ()`。返回 301 或 308 跳转不行。
  - 这个头写在客户端包自带的 `_headers` 文件里，对应的路径是 `/sandbox-v026`。
  - Cloudflare Pages：把四样东西放在网站根目录。它默认用不带扩展名的地址提供 `.html` 文件，并读取 `_headers`，所以 `/sandbox-v026` 会带上这个头。这里说的是它的工作方式，不是保证。
  - 自己搭的静态服务器（nginx、Caddy、S3 等）不读取 `_headers`。要自己配置：让 `/sandbox-v026` 直接返回 `sandbox-v026.html` 的内容，并加上这个头。
  - github.com 的 GitHub Pages 不能自定义响应头。所以在那里，默认模式下卡片显示静态内容。
  - 本机启动器自己会发这个头，不读取 `_headers`。

从源码部署到 Cloudflare（Workers Builds，连接这个仓库）：

- 构建命令：`python3 tools/assemble.py --profile public`
- 部署命令：`npx wrangler deploy --assets ./build/public/public --name <名字> --compatibility-date 2026-12-01`

部署后打开 `/sandbox-v026`，确认它直接返回页面、不跳转。

## 数据和密钥

聊天、角色和设置默认保存在当前浏览器。模型 API Key 保存在本机，调用时直接发给你选择的服务商，不经本项目的站点或同步服务器中转。启用同步时，选定的数据会离开本机。自部署站点的管理员可以读取上传到其存储的内容。

## 隐私

- 程序不收集数据，没有统计和遥测。
- 聊天、角色和设置存在你自己的浏览器里。
- 聊天内容和 API Key 由浏览器直接发给你自己选的模型服务商。你另外配置的生图服务也一样。
- 天气功能只在你使用时才请求 Open-Meteo：查找城市时发送你输入的城市名，之后按你选定城市的位置查询天气。不使用定位。
- 开启同步后，数据会上传到你自己配置的 GitHub 私有仓库，或你使用的自部署站点。
- 自部署站点的托管商（例如 Cloudflare）会按它自己的规则记录访问日志。
- 你允许联网的卡片脚本，可以访问你勾选的地址。
- 逐卡信任模式下，卡片脚本可能绕过联网限制。
- 卡片 HTML 里的外部图片，要你点“点击加载图片”后才会加载。
- 模型 API Key 默认只在当前页面的内存里。勾选“记住 Key”后，它明文保存在当前浏览器。生图服务的 Key，以及绑定 GitHub 同步时填的令牌，也只保存在当前浏览器。这三样都不进备份，也不进同步。
- 选用 OpenRouter 时，程序会读取 OpenRouter 的公开模型列表，用来判断模型能不能看图，以及有哪些生图模型。请求不带凭据，结果在浏览器里缓存一天。
- 生图结果如果是一个网址，浏览器会从这个网址下载图片。请求不带凭据，也不带来源页信息。

## 从源码构建

在仓库根目录用 Python 3.10+ 和 Node.js 22+ 执行以下命令。输出位于 `build/`。源码结构见 ARCHITECTURE.md，测试、规则和提交流程见 CONTRIBUTING.md。

```sh
python3 tools/assemble.py --profile public
python3 tools/assemble.py --profile local
python3 tools/verify_source.py
```

代码里的 `mizuki` / `smallpack` 是本项目早期的内部代号。状态追踪器兼容 OD 的格式，相关字段保持原名，方便和别的卡互通。

自有代码采用 MIT。第三方组件、原始声明和许可证见 THIRD_PARTY_NOTICES.md 及 licenses/。本项目开发中使用了 Claude（Anthropic）、GPT（OpenAI）、Gemini（Google）、Grok（xAI）等 AI 助手编写和审查代码。

## English

**Before you start**: SlothTale is a client and ships no model. Replies come from the model you connect, so what gets written depends on that model, your provider's rules and the character cards you import. Follow your provider's terms (including any age requirements) and your local laws, and only import material you have the right to use. Characters and stories are AI-generated fiction and can be wrong; keep them apart from real life. It is a browser-based AI roleplay and companion client: create characters, import cards and conversations, and connect your own model provider.

**Use it online**: open https://slothtale.com, nothing to install. It is a static site and stores nothing for you: your data stays in your own browser, and backups and cross-device sync are up to you (download a backup file, or connect your own private GitHub repository).

**What makes it different**

1. **Your data is not locked in**: a purely static web client that can run fully on your own machine; sync across devices through your own private GitHub repository or a self-hosted site. No account, no analytics, and your API key stays on your device.
2. **Lower costs**: prompts are arranged in a cache-friendly order to raise cache hits and cut API spending; every reply shows usage, cache hits and cost.
3. **Companion and roleplay modes**: long-term companionship on real time, and character roleplay that works with Tavern character cards.
4. **A companion that still feels like them**: import your ChatGPT or DeepSeek chat history in one step, turn it into a character card and long-term memory, and keep talking; long-running memory that carries emotion, with cross-chat memory (being improved); shape the voice with 👍👎 feedback; add your own instructions when regenerating, or edit replies by hand; web lookup and sending or receiving images.
5. **Tavern compatibility**: works with Tavern V1/V2 and some V3 character cards, with world books, MVU variables, regex (being improved) and card scripts (sandboxed, being improved); you can also build simple characters yourself.
6. **Planned**: turning your own characters and chats into cards, proactive messages, optional long cache retention for some models, building cards directly, and review that corrects out-of-character replies.

There are two downloads. The **client** (`SlothTale-<version>-client.zip`) starts on your own computer. Without a GitHub binding, your data stays in this browser only. After you bind your own private GitHub repository, it can sync across devices. The **site** package (`SlothTale-<version>-site.zip`) hosts the Worker with your own D1, R2 and access controls. Most people only need the client. Extract the entire client archive. On Windows run `Start_Windows.bat`, on macOS open `Start_macOS.command`, and on Linux run `./start_linux.sh`. macOS and Linux require Python 3. Keep the launcher open and use **http://127.0.0.1:18771/**. Export a backup before updating.

If Gatekeeper blocks first launch, verify the download, Control-click the launcher and choose Open, or approve it in System Settings → Privacy & Security after attempting to open it. Restore permissions with `chmod +x Start_macOS.command` if needed.

**Static hosting.** The client is a set of static web files. Besides running it locally, you can put `index.html`, `sandbox-v026.html`, `_headers` and the `plugins/` folder from the client package on any https static host, such as GitHub Pages or Cloudflare Pages, and open it from a phone too. Two things to know. First, the browser stores data per web address: at a new address you will not see your old data, so download a full backup first and import it at the new address (in Settings, open the “备份与恢复” group, then the “备份与恢复 · 更新前从这里备份” panel inside it; both buttons are there). Second, card scripts must pass checks by default. In the default mode, before running a card script, the app checks three things: the response for `sandbox-v026.html` carries the `Connection-Allowlist: ()` header; the browser really blocks the script's network access; and the browser runs the script in isolation, so a stuck script can be stopped on its own. If any check fails, the card shows static content and chat still works. The per-card trust mode is an exception that you turn on yourself. A card with trust mode on still runs its scripts when these checks fail. It is explained in FAQ 13 of the user guide (`使用说明.md`) in the client package, and the app shows a risk notice when you turn it on. The last two checks need support in the browser itself. Browsers without it (for example some mobile browsers) show static content in the default mode, and trust mode remains the explicit exception. The app requests `sandbox-v026` next to `index.html`, without `.html`, and refuses redirects. So that address must answer 200 directly, with `Connection-Allowlist: ()`. A 301 or 308 redirect does not work. The header is written in the `_headers` file that comes with the client package, under the path `/sandbox-v026`. On Cloudflare Pages, put the four items at the site root. By default it serves `.html` files at extensionless addresses and reads `_headers`, so `/sandbox-v026` carries the header. This describes how it works and is not a guarantee. A static server you run yourself (nginx, Caddy, S3 and so on) does not read `_headers`. Configure it so that `/sandbox-v026` returns the content of `sandbox-v026.html` directly, with this header. GitHub Pages on github.com cannot set custom response headers, so in the default mode cards show static content there. The local launcher sends the header itself and does not read `_headers`.

**Privacy.** The app collects no data and has no analytics or telemetry. Chats, characters and settings are stored in your own browser. Chat content and your API key go directly from your browser to the model provider you choose, and likewise to an image service if you configure one. The weather feature contacts Open-Meteo only when you use it: the city name you type when searching, then the location of the city you picked. It does not use geolocation. When you turn on sync, data is uploaded to the private GitHub repository you configure, or to the self-hosted site you use. The hosting provider of a self-hosted site (for example Cloudflare) keeps access logs under its own rules. Card scripts that you allow to go online can reach the addresses you tick. In per-card trust mode, a card script may get around the network restrictions. External images in card HTML load only after you click to load them. Your model API key stays in the memory of the open page by default. If you tick "记住 Key" (remember key), it is saved in plain text in this browser. The image-service key and the token you enter when binding GitHub sync are also saved only in this browser. None of the three is included in backups or sync. With OpenRouter selected, the app reads OpenRouter's public model lists to see whether a model accepts images and which image models exist. These requests carry no credentials, and the result is cached in the browser for one day. When a generated image comes back as a web address, the browser downloads it from that address without credentials and without a referrer.

Your API key is stored locally and sent directly to your chosen provider. The project does not relay it. Enabling sync uploads selected data to the storage you configure. A site administrator can access content uploaded to that site. Build from source using the commands above. See ARCHITECTURE.md for the source layout and CONTRIBUTING.md for tests, rules and the pull request flow. The names `mizuki` and `smallpack` in the code are early internal codenames of this project. State trackers are compatible with the OD format, and the related fields keep their original names for interoperability. Original code is MIT. See THIRD_PARTY_NOTICES.md for individual terms. Claude, GPT, Gemini and Grok assisted with development and review.
