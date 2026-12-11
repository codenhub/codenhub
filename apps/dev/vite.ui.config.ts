import { defineConfig, mergeConfig } from "vite";

import { fakeApi } from "./fake/plugin.ts";
import base from "./vite.config.ts";

// `dev:ui`: the page in Vite's dev server, with hot reload, over fake data instead of the app's server.
// Apart from `vite.config.ts`, so a build never loads the fake data.
export default mergeConfig(base, defineConfig({ plugins: [fakeApi()] }));
