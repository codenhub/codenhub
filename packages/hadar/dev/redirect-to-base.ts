import type { Plugin } from "vite";

// Vite serves `base` only with its trailing slash, while the router treats `/app` as the app's root, as its
// Home link does; a fresh load of `/app` would otherwise get Vite's "did you mean /app/" page.
export const redirectToBase = (base: string): Plugin => {
  const root = base.replace(/\/$/, "");
  return {
    name: "redirect-to-base",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        if (url.pathname !== root) {
          next();
          return;
        }
        response.statusCode = 302;
        response.setHeader("Location", `${base}${url.search}`);
        response.end();
      });
    },
  };
};
