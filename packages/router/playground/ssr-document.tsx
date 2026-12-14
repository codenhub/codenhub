// The whole document of a server-rendered page, the same on the server and in the browser that hydrates it.
import type { ReactNode } from "react";

export function Document({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <html lang="en">
      <head>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Router playground</title>
        <link rel="stylesheet" href="/app/style.css" />
      </head>
      <body className="bg-background text-text font-default min-h-screen">
        {/* Inside an element: React streams nothing while a pending boundary sits at the root. See AGENTS.md. */}
        <div id="root">{children}</div>
      </body>
    </html>
  );
}
