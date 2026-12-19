---
title: Getting richer UIs
description: Build a website or app from a short brief, use optional visual references, and inspect the result.
order: 5
---

# Getting richer UIs

A project with a working product and clear goals can supply most of the brief. Try a direct request.

> Build a landing page for this project. Use the repo, ask if you need anything and make it great.

The `design` skill covers discovery, visual decisions and checking the result. For a new page it studies published work in the same category, plans the page around one idea, finishes the first view before the rest and has the render critiqued with fresh eyes, so expect a longer run than a single pass. The `coding` skill covers implementation and behavior. Use `brainstorming` when you want help deciding what to build, such as whether customers should buy online or request a quote.

## What the project can tell the agent

A working route can settle which action to offer. A real output file can become the main visual. A component library can supply the typography, spacing and states. If the README promises a free trial but the product only offers a waiting list, expect a question before the agent makes that promise on the page.

When the product cannot run where the agent works, such as a desktop app, it rebuilds the screen for the page from the project's own styles, components and interface text. Current source files give it a faithful picture. A screenshot or recording you supply is better still.

For a **company website**, look for a sample of real work, what the team decided and why it matters to a buyer. An in-house project can show this honestly. For a **product page**, look for the moment the product earns its place in someone's workflow. For a **working UI**, try the frequent task with realistic content, then leave it and return. The selection, position and work in progress should still make sense.

## Optional references

You can supply a screenshot, point to a product or ask for a close match. Say which traits matter if you know. For example, “Use this page's left alignment and pacing. Keep our light palette and avoid gradients.” The agent can find relevant comparisons when you supply none. If the exact appearance matters and the source is inaccessible, a screenshot helps.

A comparison works at two scales. At a glance, compare where attention lands and how the page changes as you scroll. At reading size, compare the type, crop, alignment, controls and states. A matching palette can hide an entirely different layout.

## Build and inspect in two passes

One request can cover both passes. First, build the main path with real content, including loading, empty and error states where applicable. For an unfamiliar interaction, a small prototype can help you choose between approaches. Use the project's accessible components for complex controls such as menus and dialogs.

Then inspect what people actually see and use. Fix the biggest weakness, render again and check that the correction holds at other sizes.

Check the opening and the full scroll on a phone and desktop. Can you read the part of a product screenshot that proves the claim? Does the next section add something? Try the main action, keyboard navigation, narrow layouts, recovery from errors and any supported themes. A clean automated report alone cannot answer these questions.

The `design` skill includes a browser inspection script. With Playwright and Chromium available in your project, run it from the project root using the installed skill path. This example assumes a site already running on port 3000 and a workspace installation in `.agents/skills`. For a Claude workspace installation, substitute `.claude/skills`.

```sh
node .agents/skills/design/scripts/inspect-ui.mjs http://localhost:3000 --out ui-check
```

Open `ui-check/contact-sheet.png` and `ui-check/report.json`. Use `--themes light` or `--themes dark` for a single theme, and `--full-page` for a long page, which scrolls through first so sections that appear on scroll are captured. A page that scrolls an inner element, or hides content again once it leaves the viewport, needs viewport captures at several scroll positions instead. The script can flag overflow, missing images, small text, contrast, target size and focus issues. Inspect the individual screenshots at reading size and verify corrections in the affected states.

## Keep the decisions that matter

In an existing project, reuse its design system. If you keep making the same choices, record the reason alongside the relevant components or in a short project design guide. Include the primary task, constraints, recurring patterns and the examples that establish them. This saves the next contributor from guessing which details are intentional.
