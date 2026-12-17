# dev

A local app that shows every worktree of this repository, what needs attention in each, and where its packages stand, and starts, checks, and stops what the maintainer works on. It is private, never published, and never deployed.

```sh
pnpm dev
```

It opens at `http://127.0.0.1:4300`, one instance for the machine. `pnpm dev:ui` serves the page alone, with hot reload, over fake data. [Tooling](../../docs/tooling.md#development-app) has the details.

[Its specification](docs/internal/spec.md) says what the app is for, what it shows, and what it does, and [its architecture](docs/internal/architecture.md) records how it is built.

| Path      | Holds                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------- |
| `server/` | The Node.js server: worktrees, git and GitHub state, `hub` runs, servers, and the HTTP API.    |
| `client/` | The page: its model, routes, and the connection to the server.                                 |
| `shared/` | The types and records the server and the page both read.                                       |
| `fake/`   | The fake server `dev:ui` runs, with the scenarios its address chooses with `?scenario=<name>`. |
