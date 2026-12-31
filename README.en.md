[English](README.en.md) | [中文](README.md)

# SlothTale / 树懒物语

SlothTale is a free, open-source browser app for AI roleplay and long-term companionship. You can switch models and keep the same characters, chats and memories.

[Open SlothTale online](https://slothtale.com/) without installing anything or creating an account. The site does not store a copy of your chats. Back them up before clearing browser data or moving to another device.

SlothTale comes without a model. You connect your own provider, which may charge for use. Replies depend on the model, your provider’s rules and the character cards you import. Follow local laws and your provider’s terms, including age requirements. Only import material you have the right to use. AI-generated characters and stories are fictional, and replies can contain mistakes.

## Quick start

1. Open the app and read the first-run notice. The website and downloads start in Chinese for Chinese-language browsers and English otherwise. To change this, open **Settings → Appearance → Interface language**.
2. Connect a model in the setup screen or under **Settings → Chat model**. Choose a provider, enter its API key and pick a model. You can use DeepSeek directly or access models such as GPT, Claude and Gemini through OpenRouter. For an OpenAI-compatible service, use the base URL and model ID from your provider.
3. Create a character or import a card. Start a chat, choose your character and send a message.
4. Open **Settings → Backup & restore** and select **Download full backup**. Use **Import backup** there to restore it.

The detailed [user guide](packaging/使用说明.md) is available in Chinese only. The client download includes it as `使用说明.md`.

## What you can do

- **Companion** follows real time. A character can share long-term memories across chats. Import conversations from ChatGPT, Claude or DeepSeek to continue an earlier conversation. Rate replies, edit them or ask for a rewrite with specific instructions to adjust the character’s voice.
- **Roleplay** supports Tavern V1 and V2 cards and parts of V3, including world books, MVU variables, regular expressions and sandboxed card scripts. You can also create a simple character yourself.
- **Model costs** are easier to track with usage, cache hits and cost information on replies. Repeated instructions go near the beginning of each prompt. This can lower costs if your provider discounts cached input.
- **Web searches and images** are available with compatible services.

## Choose a download

Find both ZIP files on [GitHub Releases](https://github.com/Slothla/slothtale/releases). Most people will want the client.

| Download | When to use it |
| --- | --- |
| `SlothTale-<version>-client.zip` | Run SlothTale on your computer. You can back up to a file or sync through a private GitHub repository. |
| `SlothTale-<version>-site.zip` | Host your own Cloudflare Worker with D1, R2 and your own access controls. Follow the included `部署说明.txt`. |

### Run the client on your computer

Extract the entire ZIP. On Windows, double-click `Start_Windows.bat`. On macOS, open `Start_macOS.command`. On Linux, run `./start_linux.sh`. macOS and Linux require Python 3.

Keep the launcher running and open **http://127.0.0.1:18771/**. Opening the HTML file directly can interfere with the sandbox. Download a backup before updating.

If macOS blocks the launcher, verify the download first. Control-click the launcher in Finder and choose **Open**. You may need to try opening it once, then choose **Open Anyway** under **System Settings → Privacy & Security**. If the file lost its execute permission during extraction, run `chmod +x Start_macOS.command`.

## Storage, backups and sync

Your chats, characters and settings live in the current browser. Each web address has separate storage. If you switch from the local launcher to the website, export a backup at the old address and import it at the new one.

To sync across devices, open **GitHub sync**. Create a private repository with a README. Give a fine-grained token access to that repository only, with read and write access to its contents. Set an expiry date. Connect the same repository on each device. Git history can retain content after you delete it.

You can also sync through a self-hosted site. Its administrator can read data you upload. The hosting provider may keep access logs.

## Privacy

- SlothTale has no analytics or telemetry. Your browser sends requests directly to your chosen model or image provider. The SlothTale site does not relay your API key.
- The model key stays in page memory by default. **Remember key** saves it in plain text in this browser. The image service key and GitHub token also stay in this browser. Backups and sync exclude all three credentials.
- With OpenRouter selected, the app requests public model lists to check image support. It sends no credentials for these lists and caches them for a day. If an image service returns a URL, the browser downloads the image without credentials or a referrer.
- Weather searches send the city name and then the selected city’s coordinates to Open-Meteo. The app does not request your device location.
- External images in card HTML load when you click to load them. Scripts can access addresses you allow. Trust mode for an individual card can let its scripts bypass network restrictions.

## Host the client as a static site

Copy `index.html`, `sandbox-v026.html`, `_headers` and the `plugins/` folder from the client ZIP to the same directory on an HTTPS host. Keep their relative paths intact.

By default, the app checks the sandbox response header, whether the browser blocks script network access and whether it can stop a stuck script in isolation. If a check fails, the card displays static content and chat still works. This can happen on mobile browsers. Enabling trust mode for a card allows its scripts to run even when these checks fail. Read the warning first.

The app requests `sandbox-v026` beside `index.html`, without the extension. That address must return the contents of `sandbox-v026.html` directly with status 200 and the header `Connection-Allowlist: ()`. Redirects will fail the check. The local launcher sends this header. On Cloudflare Pages, put the files at the site root so the supplied `_headers` rules apply. On a server that ignores `_headers`, configure the response yourself. GitHub Pages does not support custom response headers, so cards there display static content by default.

## Build from source

Use Python 3.10+ and Node.js 22+ at the repository root. Output goes to `build/`. Source builds default to Chinese. Add `--default-lang au` to an assembly command to follow the browser language.

```sh
python3 tools/assemble.py --profile public
python3 tools/assemble.py --profile local
python3 tools/verify_source.py
```

See [Architecture](ARCHITECTURE.md) for the source layout and [Contributing](CONTRIBUTING.md) for tests and pull requests. The names `mizuki` and `smallpack` come from early versions. State trackers keep OD-compatible field names for interoperability.

## License

SlothTale’s own code uses the [MIT license](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) and [licenses](licenses/) for bundled components. Claude, GPT, Gemini and Grok assisted with development and review.
