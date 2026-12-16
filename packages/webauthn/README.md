# @codenhub/webauthn

WebAuthnKit checks WebAuthn and passkey registrations and sign-ins on the server. It builds the options the browser takes, runs every check the WebAuthn specification requires on the response the browser sends back, and returns the credential to store, on Web Crypto alone, so the same code runs on Node.js, Cloudflare Workers, Deno and Bun.

> **Experimental, not implemented yet:** This version is a scaffold with no usable API. Its scope is approved and the build is tracked in [codenhub/codenhub#1090](https://github.com/codenhub/codenhub/issues/1090); its API, behavior and build output will change before a first release.

## Installation

```sh
pnpm add @codenhub/webauthn
```

## Usage

Nothing is usable yet. This section will show registering a passkey and signing in with it once the API is built.

## Documentation

- [Documentation overview](docs/index.md)

## Requirements

- Node.js 26 or newer, or another runtime with Web Crypto: Cloudflare Workers, Deno or Bun.
- ESM-aware package resolution.
- No runtime dependencies.

## License

Licensed under [Apache-2.0](LICENSE).
