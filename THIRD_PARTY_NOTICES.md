# Third-party notices / 第三方声明

| 组件 | 快照里的版本 | 用途 | 许可与原文 |
|---|---|---|---|
| Acorn | 8.15.0 | 沙箱 JavaScript 解析 | MIT · licenses/Acorn-LICENSE.txt |
| Zod | 4.1.13 | 沙箱输入结构校验 | MIT · licenses/Zod-LICENSE.txt |
| PDF.js | 6.5.438 | 附件 PDF 阅读和文本提取 | Apache-2.0 · licenses/PDFjs-LICENSE.txt；页面内保留嵌入声明 |
| Lucide | 快照未记录发行版本 | 界面图标 | ISC · licenses/Lucide-Feather.txt |
| Feather | 快照未记录发行版本 | Lucide 中的衍生图标 | MIT · licenses/Lucide-Feather.txt |
| [chat-demo](https://github.com/deepseek-ai/chat-demo/tree/cdf9617c5f265d58e0e1805635b2c10a3d41284d) | cdf9617 | 深海蓝主题样式参考 deepseek-ai/chat-demo（MIT） | Copyright (c) 2026 DeepSeek · licenses/chat-demo.txt |
| jQuery | 3.7.1 | 独立插件兼容环境 | MIT · licenses/jquery.txt |
| Lodash | 4.18.1 | 独立插件工具库 | MIT · licenses/lodash.txt |
| jose | 6.2.18（站点锁文件） | 自部署 Worker 身份令牌验证，由 npm ci 安装 | MIT · licenses/jose.txt（取自 npm 包 jose@6.2.18 的 LICENSE.md） |
| Wrangler | 4.168.0 | 自部署 CLI，由 npm ci 安装 | MIT OR Apache-2.0 · 版本和许可声明见 site-template/package-lock.json（下载站点包为 package-lock.json）；依赖包自带原文 |
| Open-Meteo | 在线服务，无捆绑版本 | 可选天气数据 | CC BY 4.0 · https://open-meteo.com/ · 在线服务，按 CC BY 4.0 署名，许可正文见链接 https://creativecommons.org/licenses/by/4.0/ ，不随包附带 |
| Stable Character Builder（方法） | v2026111703 | 角色创作与审计的方法来源：改编进 `src/workshop/scb_templates.js`；改动：用中文重写，并重组为按任务发送的模板 | CC BY 4.0 · 作者 sloth03 · 按 CC BY 4.0 署名并注明改动，许可正文见链接 https://creativecommons.org/licenses/by/4.0/ ，方法原包不随包附带 |

随包分发的第三方组件，许可证完整原文都在 `licenses/` 目录。有两项不随包分发，所以 `licenses/` 里没有对应正文：Wrangler 由使用者自己用 npm 安装，许可原文在它的依赖包里；Open-Meteo 是在线数据服务，本项目不分发它的任何代码或数据，只按 CC BY 4.0 的要求署名并给出许可链接。

Stable Character Builder 是 sloth03 创作的角色卡写作方法，采用 CC BY 4.0。本项目没有分发方法原包，只把其中一部分规则改编成 `src/workshop/scb_templates.js` 里的任务模板：文字用中文重写，结构重组为按任务发送的模板，每个模板记录了对应的原包文件和版本。原方法的署名只针对方法本身，不延伸到用户自己写的角色内容。

独立编写的 TavernHelper 兼容代码保留插件目录内的 LICENSE.txt 与 THIRD_PARTY_NOTICES.txt。

联网助手的 DeepSeek 请求和结果解析参考了 [deepseek-ai/chat-demo](https://github.com/deepseek-ai/chat-demo) 的 `src/services/api/client.ts`、`types.ts` 与 `parseEvent.ts`（服务端工具、内容块、引用和用量字段）。Copyright (c) 2026 DeepSeek，[MIT 许可原文](https://github.com/deepseek-ai/chat-demo/blob/main/LICENSE)。未捆绑该客户端代码。

## KaTeX 0.16.22

https://github.com/KaTeX/KaTeX · npm katex@0.16.22, dist/katex.min.js

The MIT License (MIT)

Copyright (c) 2013-2020 Khan Academy and other contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
