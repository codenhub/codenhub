---
title: Overview
---

# WebAuthnKit

`@codenhub/webauthn` checks WebAuthn and passkey registrations and sign-ins on the server, on Web Crypto alone.

This version is a scaffold: nothing in it is usable yet. Once built, the package builds the options the browser's `navigator.credentials.create()` and `.get()` take, runs every check the WebAuthn specification requires on the response the browser sends back, and returns the credential record to store. It stores nothing; the caller keeps the challenges and the credentials, as it keeps its users.

## Setup

### Installation

```sh
pnpm add @codenhub/webauthn
```

## Requirements

- Node.js 26 or newer, or another runtime with Web Crypto: Cloudflare Workers, Deno or Bun.
- ESM-aware package resolution.
- No runtime dependencies.

All public symbols are imported from `@codenhub/webauthn`; there are no public subpath exports.
