import path from "node:path";

/* The `href` of each `<link>` in a page whose `rel` holds the word
   `stylesheet`, as written. Template code is read as text, so a path it
   prints names no file and is passed over. */
export function stylesheetHrefs(text: string): string[] {
  const tags: string[] = [];
  const start = /<link\b/gi;

  for (let match = start.exec(text); match !== null; match = start.exec(text)) {
    const end = text.indexOf(">", start.lastIndex);

    if (end === -1) {
      // No `>` follows, so no tag after this one ends either.
      break;
    }
    tags.push(text.slice(start.lastIndex, end));
    start.lastIndex = end + 1;
  }

  return tags.flatMap((tag) => {
    const attributes = new Map<string, string>();

    /* A name is read to the end of its run with or without a value, so a long
       run that no `=` follows is read once; one without a value sets nothing. */
    for (const [, name, ...values] of tag.matchAll(
      /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
    )) {
      // The first of two attributes of one name wins, as in HTML.
      if (values.some((value) => value !== undefined) && !attributes.has(name!.toLowerCase())) {
        attributes.set(name!.toLowerCase(), values.find((value) => value !== undefined) ?? "");
      }
    }

    const href = attributes.get("href");
    const rel = (attributes.get("rel") ?? "").toLowerCase().split(/\s+/);

    return rel.includes("stylesheet") && href !== undefined ? [href] : [];
  });
}

/* The file an `href` names: from the page's folder, or from `root` when it
   starts with `/`, its query and fragment dropped. Nothing for a URL with a
   scheme or a host, which names no file of the project. */
export function fileOfHref(href: string, page: string, root: string): string | undefined {
  const written = href.trim();

  if (/^[a-z][a-z\d+.-]*:/i.test(written) || written.startsWith("//")) {
    return undefined;
  }

  let file: string;

  try {
    file = decodeURIComponent(written.replace(/[?#][\s\S]*$/, ""));
  } catch {
    // A `%` that starts no escape, as template code may write.
    return undefined;
  }

  if (file === "") {
    return undefined;
  }

  return file.startsWith("/") ? path.join(root, file) : path.resolve(path.dirname(page), file);
}
