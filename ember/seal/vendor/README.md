# Vendored code

`noble-curves-25519.mjs` is the X25519 and Ed25519 part of [noble-curves](https://github.com/paulmillr/noble-curves). It is used only when the browser's own WebCrypto lacks one of them (see `../curves.mjs`).

| | |
|---|---|
| `@noble/curves` 2.5.2 | `sha512-3bU/EFdhd0MOqZOtnbY3LleUMT4ZFoGJxSWo8vZkmDnsxcQ3iUPHJ0F9PV6nQHo3RAaAG9VGy/OJYQUCk93meQ==` |
| `@noble/hashes` 2.5.1 | `sha512-mhnBGOEFngMqupzVZ3fN0kiDrb5SMM9mXnG3FE4FlUSR+wRlaUr1P5GGvTc7aaiZfW5ZtDwPMILuy7IyNpIE4g==` |
| Licence | MIT, (c) 2022 Paul Miller ([LICENSE](LICENSE)) |
| Size | 36 KB minified, loaded on demand; a browser that has both algorithms never asks for it |
| Checksum | SHA-256 in [CHECKSUM](CHECKSUM), verified by `ember/test/seal-curves.test.mjs` |
| Audits | Trail of Bits 2023, Kudelski 2023 and Cure53 2024; the reports are in the library's repository. Version 2.5.2 is later than those reports. |

The file is one ES module, bundled and minified by esbuild 0.28.2 and not changed in any other way. It makes no network request and uses neither `eval` nor WebAssembly. `node build.mjs` rebuilds it from npm and compares.

BigInt arithmetic in JavaScript is not constant-time, which is one reason the native implementation is always preferred.
