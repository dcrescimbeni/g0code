<p align="center">
  <img src="./assets/prod/black-universal-1024.png" width="80" height="80" alt="g0" />
</p>

<h1 align="center">g0 Code Canvas</h1>

g0 is a canvas for working with coding agents. Start with a question, branch from an answer to explore another approach, and keep the alternatives side by side. You can also bring an existing thread into a canvas.

**g0 is an unofficial fork of T3 Code.** It is independent of T3 Tools, Inc., which does not maintain, sponsor, or endorse it.

## Mac alpha

The alpha is for Apple Silicon Macs. It has no Apple Developer ID signature or notarization. macOS may block the first launch. You can also [run from source](#run-from-source).

1. Download [`g0-Code-Canvas-0.1.1-alpha-arm64.dmg`](https://github.com/dcrescimbeni/t3code/releases/download/v0.1.1-alpha/g0-Code-Canvas-0.1.1-alpha-arm64.dmg) from the [v0.1.1-alpha GitHub Release](https://github.com/dcrescimbeni/t3code/releases/tag/v0.1.1-alpha).
2. Open the DMG, drag **g0 Code Canvas** into **Applications**, then eject the disk image.
3. Open **g0 Code Canvas** from Applications. If macOS blocks the unsigned alpha, run `xattr -cr "/Applications/g0 Code Canvas.app"` (or follow [Apple’s instructions](https://support.apple.com/en-us/102445)) only if you trust the download. If startup pauses after replacing an earlier build, check for a macOS Keychain prompt.
4. Open a project folder and choose a coding agent you already use, such as Codex or Claude Code.

g0 starts with an empty project list and leaves T3 Code’s data alone. Both apps can edit the same files if you open the same checkout. Product analytics are off by default. Packaged builds check GitHub Releases and notify you when a new DMG is available to download.

## Run from source

Install [Vite+](https://viteplus.dev/guide/) and run these commands.

```sh
git clone https://github.com/dcrescimbeni/t3code.git
cd t3code
vp i
vp run dev
```

Open the pairing URL printed by the development server. The development build includes Replay (dev) for trying the interface without a paid model. For the desktop client, run `vp run dev:desktop`. See the [development guide](./docs/operations/00_development.md) for troubleshooting.

## Running alongside T3 Code

Run `vp run dev:desktop:stable` for a desktop build that keeps its projects, conversations, settings and Electron profile under `~/.g0/stable` and listens on port `4873`. Installed agent CLIs still use their own accounts.

The regular desktop build uses `~/.g0/userdata` and port `3873`. Hot reload uses separate development state. g0 ignores `T3CODE_HOME` and does not import T3 Code data.

## Distribution

To build the DMG locally on an Apple Silicon Mac with the Xcode command line tools and Rust installed, run `vp run dist:desktop:dmg:arm64 --build-version 0.1.1-alpha`. The file is written to `release/`.

The installers, app store listings and hosted services linked in the inherited [documentation](./docs/README.md) belong to the upstream project.

## License and attribution

The source code is distributed under the [MIT License](./LICENSE). The [upstream trademark policy](./TRADEMARK.md) covers the original project's names and marks. The g0 wordmark uses outlined Space Grotesk lettering.
