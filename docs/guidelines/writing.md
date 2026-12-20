---
status: IMPLEMENTED
last_updated: 2026-12-20
scope: How text for the people who use what the repository ships is written, and the voice of everything a person reads.
---

# Writing guidelines

Text for contributors is terse, as the [documentation guidelines](documentation.md#writing) say. This document covers text for users, the people who use, run, or integrate with what the repository ships: a package's README and public docs, an app's README, the API documentation of what a package exports, and error messages. Its [voice](#voice) holds for everything a person reads.

## Explained, not listed

The usual failure of text for users is a sentence that names five behaviors so each counts as mentioned. Unpack it. For each behavior, say what happens, why when the reason helps the reader predict related behavior, and what to do about it, with an example when it is not obvious.

Before, compliant but unusable:

> Invalid paths, duplicate patterns, query or hash content, and dot segments throw.

After:

> Paths are checked when you register them, so a mistake fails at startup instead of on some unlucky click. These all throw:
>
> - Two routes with the same shape. `/users/:id` and `/users/:name` match exactly the same URLs, so the second could never win. Keep one of them.
> - A query or hash in the pattern. `/search?q=:term` throws: routes match the path only. Read the query from the matched URL instead.
>
> …and so on for each case, with its fix.

Error and limitation sections get the same care. A reader there is usually stuck, so give the cause and the way out, not just the condition.

## Documents that teach

A guide, a README, or any page meant to teach what the project ships to someone new owes more than accuracy: it owes completeness, in an order a reader can follow.

**Start from an inventory.** Before writing, list what the document owes the reader: each entrypoint, option, and default; each capability, constraint, failure, known limitation, and workaround; each thing deliberately not done; and each security, accessibility, and performance responsibility left to the reader. Pull from the source, the tests, the internal docs, and the scoped `AGENTS.md` files. Tests are the most reliable list of edge cases a reader can hit, and a trap that a reader could fall into needs a reader-facing explanation too. Decide where each item is explained; an item without a home means the document is not finished. The inventory is a working aid and need not be committed.

**Tell it as a story.** A reader should be able to go through the pages in order and come out knowing the thing, the way a good tutorial teaches a tool rather than a manual listing its buttons.

- **Open with the problem.** Say what it is for and what it saves the reader from doing by hand, before any API appears.
- **Order by need, not by module.** Put first what a newcomer needs first, then what they reach for next. Source layout is the wrong order more often than not.
- **Carry a running example.** One small, realistic scenario that grows across pages connects them and shows how features combine. Add something on each page instead of starting over.
- **Common case first, edge cases after.** Start with the smallest example that works, then realistic use, then limits, failures, and workarounds. A reader who stops early has still learned something correct.
- **Hand off at the end.** Each page ends by saying where to go next and why.

## Voice

Documents that teach, such as guides, READMEs, and tutorials, use the voice below. Everything else a person reads to check or decide, such as specifications, guidelines, changelogs, issues, and pull request descriptions, is plain: precise and friendly, without the jokes. A reader of a specification is checking compliance, and a reader of a changelog is deciding whether to upgrade; neither is helped by a wink. The guardrails below hold for plain text too.

Rejected: the playful voice in every document, changelogs and pull request descriptions included, because those are read to check or decide, where a joke costs the reader time and rewards nothing.

Write like a knowledgeable friend explaining something they built: precise, a little dry, and happy to grin about the odd parts. Humor lives in the connective prose, such as introductions, transitions, and asides, and in notes, tips, informational callouts, and anything else where nothing is at risk. There it rewards the reader without slowing them down.

The kind of thing that fits:

- "It needs a note? Then note it." — when an API does exactly what its name says.
- "Tokens expire, because security, duh." — teasing the domain, not the reader.
- "This is the boring part. It's also the part that pages you at 3 a.m., so stay with us."

Guardrails:

- **Aim jokes at the situation, the domain, or ourselves, never at the reader.** "Duh" about token expiry is fine; "duh" about someone not knowing something reads as contempt, and these documents assume a reader who does not know.
- **Keep the plain meaning recoverable.** Many readers are not native English speakers, and many read through a translator or an LLM. A pun can add to a sentence, but the sentence must still state the fact literally.
- **Keep it out of warnings, security notes, error explanations, and copyable code.** A reader in those places needs the fact, nothing else. Example code may use playful names in snippets meant only to be read; code meant to be pasted uses realistic names.
- **One wink, not a stand-up set.** A light touch every few paragraphs is enough. If a joke needs explaining or has to be forced in, cut it.
- **Leave existing tone to its owner.** A writer does not change the tone of existing text, adding jokes to it or sanding them off, without the approval of whoever owns that text. Fix what is wrong or unclear; keep the voice it was written in.

A project's brand guideline, when it has one, MAY refine this voice: move it toward formal or toward playful, extend it to other documents, add principles and words to use or avoid, and set the voice for surfaces this section does not cover, such as a website or marketing copy. Where the two differ on tone, the brand guideline wins for that project. The guardrails above hold either way. The [documentation index](../README.md) links it.

## Public package docs

A package's hand-authored public docs are documents that teach. A generated `docs/reference/` page follows `docs/specs/packages-reference.md` instead, and `docs/internal/` is for maintainers.

- **The inventory** lists each export as well as each entrypoint, and pulls from the package's `docs/internal/` and `AGENTS.md`.
- **The index opens with the problem**, before any API appears.
- **The running example** is a small, realistic scenario from an app that uses the package, such as a login flow or a settings screen, grown across the pages.
- **The voice is the playful one** above. Warnings, security notes, error explanations, and copyable code stay plain.
