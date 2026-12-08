# content/

导入和编解码：角色卡、OD 格式卡包、聊天记录、ZIP，以及导入身份。
导入时保留原始文本。

## 片段

按拼接顺序列出。顺序以 `src/manifest.json` 为准。

- `content/02066_card_and_message_codec.js`
- `content/workshop_card_import.js`
- `content/02863_od_import.js`
- `content/04128_zip_and_chat_import.js`
- `content/09652_imports.js`
- `content/19966_import_identity.js`

## 包装链

同一个函数会被后面的片段再包一层。下面按拼接顺序列出每个函数经过的片段。改其中一环之前，先看整条链。

- `renderAuxModel`（包装）：`app/04000_settings_archive_and_models.js` → `content/09652_imports.js`。
- `stableCardData`（包装）：`content/09652_imports.js` → `mvu/16641_lifecycle.js` → `mvu/19164_auxiliary_requests_and_ui.js`。
- `renderImportCompanionKinds`（包装）：`companion/11659_memory_weight.js` → `content/19966_import_identity.js`。
