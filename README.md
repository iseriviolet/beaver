# beaver 0.2.0

Personal Markdown library and conversational drafting preview. This is a separate Tauri 2 app based on Moose's woodland artwork, themes, vault and packaging workflows.

## Navigation

Home has recent documents and templates. Library lists every saved document. Assistant works on the current document when one is open. Open Settings from the foot of the sidebar or the gear in the phone header. Preferences includes appearance and the assistant model. Use API keys to manage each provider. Opening Settings leaves the current draft and conversation in place.

Use Ctrl+K for search, Ctrl+, for Settings, Ctrl+S to save the document and Escape to dismiss dialogs.

## Try it

Open a template or import a UTF-8 Markdown file. Choose Edit to change the source and Save to create a library copy. Checkboxes in Read mode persist independently of the source. Reset progress restores the original checkbox values. Changes to a task's wording can reset its progress.

For AI drafting, add an OpenRouter key in Settings. Select Paste notes, paste unstructured text and choose Create draft. Review the result, ask for changes, edit directly or undo the last proposal. Save copy preserves an existing original. Drafts and conversation are in memory only. Save before closing the window.

Talk to Beaver also accepts typed messages. Record sends a clip to Deepgram on stop or after 60 seconds. This requires a Deepgram key and webview microphone support. Check the transcription before sending. Replies are text. Send includes the current document and up to 12 recent conversation messages with your request. Cloud calls can incur charges. No keys are included.

Windows stores keys in Credential Manager. Other builds use Moose's file vault with a device-local key. Markdown and progress are unencrypted under the app's local data directory, on Windows under %LOCALAPPDATA%/io.github.iseriviolet.beaver. Documents are UUID-named files in documents/. Back up that folder and library.sqlite3 while the app is closed. Settings → Backups provides [manual encrypted Google Drive backups and reviewed imports](bridge/README.md). Each snapshot includes saved Markdown and checklist progress. Changed versions are imported as copies.

## Development

Use Node 24+, stable Rust 1.92+ and the platform Tauri prerequisites. Windows requires MSVC build tools and WebView2.

```
npm ci
npm run check
npm test
npm run build
cargo test --release --locked --manifest-path src-tauri/Cargo.toml
npm run tauri -- build --ci --bundles nsis
```

After building the frontend, run `npm run test:ui` with Edge installed for the local interface smoke test. This uses a temporary browser profile and simulated Tauri commands. Set `BEAVER_BROWSER=chrome` to use Chrome.

Linux RPM/DEB and Android APK workflows are prepared but unverified. Android microphone permission handling is pending. Photos, OCR, spoken replies, URL fetching and automatic synchronization are future work.

## Icons

[Chisel](icons/chisel.svg) is the launcher and window icon. Regenerate the Tauri assets with `npm run icons`. The matching monochrome sidebar path is in `src/woodcut.tsx`. Alternatives are [Paddle](icons/paddle.svg), [Lodge](icons/lodge.svg) and [Fold](icons/fold.svg).
