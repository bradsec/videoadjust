# videoadjust

[![Tests](https://github.com/bradsec/videoadjust/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/bradsec/videoadjust/actions/workflows/tests.yml)
[![Version](https://img.shields.io/github/package-json/v/bradsec/videoadjust)](package.json)
[![License: MIT](https://img.shields.io/github/license/bradsec/videoadjust)](LICENSE)
[![Live site](https://img.shields.io/website?url=https%3A%2F%2Fvideoadjust.com%2F&label=videoadjust.com)](https://videoadjust.com/)

A private video editor that runs in your browser. Trim, crop, resize and rotate, correct colour, apply styles and overlays, add music and adjust or extract audio, make GIFs and save frames. [Mediabunny](https://mediabunny.dev/) runs conversion locally through WebCodecs, so your videos are processed on your device and never uploaded.

**Live app: https://videoadjust.com/**

![videoadjust app interface](screenshot.png)

## Features

- Edit MKV, WebM and MPEG-TS files while the browser measures frame rate and bitrate. Output settings, estimates and export become available when measurement finishes.
- Shrink video, extract MP3, M4A or WAV audio, and make GIFs.
- Trim and cut clips, and check each join before exporting; crop, rotate, resize and correct colour.
- Add styles, captions, text, images and music. Save captions as SRT, and save still frames.
- Preview changes before export. The live app works offline after its first load.

## Privacy

Your videos are processed on your device and never uploaded. The static app has no analytics or remote assets. See [detailed features and privacy](docs/development.md#detailed-features).

## Browser support

The app checks browser capabilities at runtime and explains unavailable options. See [browser support and tested engines](docs/development.md#browser-support).

## Run locally

Requires Node 22 or later and pnpm 10 or later.

```sh
pnpm install
pnpm dev
```

See [development and deployment](docs/development.md) for checks, build and release details.

## Support

If videoadjust is useful to you, please consider starring the repository to help others discover it.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/C8G129FZKM)

## Credits and license

Built with:

- [mediabunny](https://github.com/Vanilagy/mediabunny) (MPL-2.0)
- [@mediabunny/aac-encoder](https://github.com/Vanilagy/mediabunny/tree/main/packages/aac-encoder) and [@mediabunny/ac3](https://github.com/Vanilagy/mediabunny/tree/main/packages/ac3) (MPL-2.0, with LGPL-2.1-or-later FFmpeg WASM)
- [@mediabunny/mp3-encoder](https://github.com/Vanilagy/mediabunny/tree/main/packages/mp3-encoder) (MPL-2.0, with LGPL-2.0-or-later LAME WASM)
- [Lucide Icons](https://github.com/lucide-icons/lucide) (ISC and MIT)
- [@types/dom-webcodecs](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/dom-webcodecs) and [@types/dom-mediacapture-transform](https://github.com/DefinitelyTyped/DefinitelyTyped/tree/master/types/dom-mediacapture-transform) (MIT, development only)

See the [complete credits and licence audits](docs/third-party.md) and [full third-party notices](THIRD-PARTY-LICENSES.txt).

videoadjust is licensed under [MIT](LICENSE).
