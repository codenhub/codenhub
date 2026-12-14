import type { Connect, Plugin } from "vite";

// What the dev servers serve besides the playground's own files:
// - `/app/shim` and the paths under it get `shim.html`, the playground without the Navigation API, so a reload or a
//   fresh load of one of its pages stays in that mode;
// - `/elsewhere` gets a small page outside the app, for links and history that leave the document.
export const OUTSIDE_PAGE = `<!doctype html>
<html lang="en">
  <head><meta charset="UTF-8" /><title>Outside the app</title></head>
  <body><h1 id="outside">Outside the app</h1></body>
</html>
`;

const SHIM_ROOT = "/app/shim";

const hasExtension = (pathname: string): boolean => /\.[^/]*$/.test(pathname);

export const playgroundPagesMiddleware: Connect.NextHandleFunction = (request, response, next) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (url.pathname === "/elsewhere") {
    response.statusCode = 200;
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(OUTSIDE_PAGE);
    return;
  }
  const inShim = url.pathname === SHIM_ROOT || url.pathname.startsWith(`${SHIM_ROOT}/`);
  if (inShim && !hasExtension(url.pathname) && (request.headers.accept ?? "").includes("text/html")) {
    request.url = `/app/shim.html${url.search}`;
  }
  next();
};

export const playgroundPages = (): Plugin => ({
  name: "playground-pages",
  configureServer(server) {
    server.middlewares.use(playgroundPagesMiddleware);
  },
});
