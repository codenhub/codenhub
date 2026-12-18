---
name: design
description: Visual design, art direction and UX for landing pages, websites, homepages, apps, dashboards, forms, flows and components. Use when creating, implementing, restyling or reviewing any visible UI, matching a screenshot or reference, polishing a generic, awkward or AI-generated interface, checking accessibility or contrast, choosing fonts, spacing or colors, or adding interface motion. Also covers email, slides, posters, thumbnails, social posts, carousels, stories and video frames. Excludes software architecture, API and data design without a visual interface.
---

# Design

Start with what someone should understand or accomplish. A brief like “make it great” delegates visual judgment. Discover the material, choose a direction and build the requested work. Treat the first working render as a draft. Leave time to look at the actual pixels, challenge the strongest design choice and repair the weakest part before delivery.

## Fit The Work

- **Small change.** Inspect the surrounding component, preserve its visual language and verify the affected states and sizes. Check the details below on the changed component. Skip the full discovery and direction exercise.
- **Review.** Inspect the render and the applicable checks below. Identify what works, then prioritize concrete problems by their effect on the viewer or task. Give the smallest useful correction. Leave implementation for a request to change it.
- **One decision.** Gather only the context and specimens needed to make it. Test the choice where it will be used.
- **New surface or substantial redesign.** Follow the process below. Keep working notes out of the interface and the handoff.

## Establish The Brief

1. Open relevant project instructions, product docs, routes, representative screens, actual content and available assets. Follow a real path through the product when possible. Check what actually ships, who uses it, what they came to do, how often and under what viewing conditions. A roadmap item is not a live feature.
2. Identify the main decision or task, the evidence needed for it, the next action and its real destination. Rank the content into a few levels of importance. Separate public facts from implementation details, sample data and assumptions. Use safe, realistic examples without exposing private records. Never invent proof, capabilities, endorsements, metrics, prices or working links.
3. Before asking, check whether the brief, project or focused research already settles the issue. Ask only if the answer changes the requested work. Linking an existing contact form does not require choosing how submissions are delivered. As soon as a consequential choice remains unclear, ask a short question with the conflict, alternatives and a recommendation. For instance, “The brochure offers tours, but booking is closed. Can visitors still arrange a visit? I’d link to the staffed enquiry form if so.” Continue independent work. Never ship a guessed action. Choose reversible visual details yourself unless the user wants to decide.
4. Respect the brief, explicit exclusions, platform conventions and established system. Reuse the project's components, tokens, fonts and interaction patterns. Distinguish an existing product system from an unfinished starter theme. If a system value fails accessibility, use the nearest passing value and report the gap. Clarify genuine conflicts between requirements before committing to either.

## Learn From References

For new work, study a strong example before composing. Open supplied images, pages and project examples. For long captures, inspect the whole at thumbnail size for rhythm, then crop the opening, a meaningful middle and a detail at readable size. Check that the view loaded, including lazy media and motion. Name one observable choice that solves a problem in the brief and how to judge your version against it. A brand name, snippet or list of files gives you no comparison.

- **Without supplied examples**, use neighboring screens first for an established product. For a new public site or an open visual direction, find and inspect published work for a similar audience or task. A product screenshot supplies content. Study a well-designed page to learn how to present that content. Seek a counterexample outside the category when the examples share one look. Use approved sources without sending private material. A page that must work offline can still benefit from public research when access is permitted. Respect a restriction on research separately. If access fails, try local examples, rendered product screens or the actual output. Say what you could not inspect. Ask for a missing reference when fidelity depends on it.
- **For inspiration**, translate each requested trait into a visible decision. For instance, a narrow left-aligned headline above a wide, closely cropped working view sets pace and relative scale. A dark palette alone reproduces neither. Give different references distinct jobs. Take visual craft from the examples and the argument and evidence from the project. Follow a reference's section order or copy when requested. Keep a short list of what to adopt and what to avoid, including explicit negatives.
- **For requested layout, pacing or a close match**, identify measurable landmarks before building. Note the fraction of the frame occupied by the main column, the headline width and lines, where the visual starts and how much is visible before the next section. Render at the source viewport when known. If a screenshot may be scaled, state the viewport assumption and check both the supplied image width and the intended display width. A fixed-width panel can match at one and drift at the other. Place the images side by side or overlay them, compare the same landmarks and fix unintended differences. Preserve accessible sizes and respect rights to assets, type and copy.
- Explicit choices and strong reference evidence take precedence over style defaults below. Preserve legibility, accessibility and truthful content. When references disagree, follow the user's stated priority or ask which conflicting result they want.

## Direction

- For **landing pages, company sites and other public websites**, read [references/websites.md](references/websites.md) before planning the page. Work out the argument, the visual evidence and how attention moves through the whole site.
- For **apps, tools and flows**, read [references/app-ui.md](references/app-ui.md). Compose around a person performing the main task, with real content density and state transitions. A checkout, a reading app and a trading desk need different structures.
- For **social posts, carousels and stories**, read [references/social.md](references/social.md) and [references/imagery.md](references/imagery.md). Check the actual feed crop and thumbnail.

For expressive work with an open direction, render quick, materially different openings with real words and assets. A rough crop and type study is enough to compare. Change what takes the stage, how it fills the frame and how the viewer discovers the point. Compare at a glance. What dominates, where does the eye go next, what will they remember? Commit to the strongest idea and carry it through the work. If replacing the name and screenshot would make this a competitor's page, change the composition itself.

Test the hardest visual early at the intended size. Get or make the asset, compose with actual type and try the narrow crop. If the idea falls apart, change scale, medium or composition and test again. A quiet, type-led solution earns its place when the words and their setting carry the idea. Missing art is a reason to find another way to show the subject or ask for a necessary asset. When expressive effects support the idea, read [references/effects.md](references/effects.md) and build them with a convincing static state.

## Build With Real Content

- Read [references/typography.md](references/typography.md) for type selection, pairing, scale and setting. When free to choose a new typeface, compare at least three candidates across two constructions on the actual words, numerals and scripts. Judge wrapping, weight and voice at display and reading sizes.
- Read [references/imagery.md](references/imagery.md) when planning visual material, including when a page seems to lack it. Establish the source, rights and viable crops before committing the layout.
- Read [references/color.md](references/color.md) for palettes, accents, themes, status and data. Test the palette against the actual imagery, text and adjacent states.
- Read [references/interaction.md](references/interaction.md) for interactive work, including navigation, forms and demonstrations. Read [references/motion.md](references/motion.md) before adding interface motion. Check the applicable states while building.

Use the principles below to refine the render. They are starting points for judgment. A specific visual concept can call for a dramatic composition, layered materials, exuberant color or a deliberately spare layout.

## Hierarchy, Space And Layout

- **Compose for the eye.** Use scale, position, contrast and detail together. A headline and a visual can read as one focal point. Give them a quieter field. In a queue, aligned values and a clear selection can do more than an oversized title. Mark the next action clearly when there is one.
- **Group by distance.** A label belongs closer to its field than to the previous field. Step gaps from within an item to between items, groups and sections. Start with the project's scale, or a short scale such as 4, 8, 12, 16, 24, 32, 48, 64, 96. Check the rendered gaps where margins meet.
- **Use a grid with a purpose.** Keep landmarks aligned across comparable rows and sections. Change scale, alignment or medium where the job changes. Align optically, especially round icons, triangles and punctuation. If an edge almost lines up, align it or make the departure unmistakable.
- **Set the real words.** Give each text role a consistent style and make changes of emphasis perceptible. Read headlines aloud across line breaks. Balance lines by editing copy or adjusting measure before shrinking type. Aim for 45–75 characters per line of reading text where space allows. Left-align long passages in left-to-right scripts and center only short groups.
- **Density follows use.** Repeated scanning benefits from compact, stable rows. A single decision benefits from space. A page may need both. Long names, translated labels, multiline errors, empty and crowded states, wide screens and narrow containers reveal where the layout breaks.

## Visual Language

Set a family of shapes, materials and type treatments for the subject. Repeat them by role. This gives a deliberate exception the power to stand out.

- Start separation with space and alignment. Add a line for a pane edge or a row that must be tracked, a surface change for a region, a shadow for elevation. A floating menu may need a crisp edge and a soft shadow. Avoid framing the same group twice or boxing every item in an already bounded pane. Keep control boundaries visible.
- Match related controls in height, radius, padding and type. Separate primary, secondary and quiet actions by emphasis. Scale corner radii with the object and fit nested curves concentrically.
- **Finish the controls.** Use the project's icon set or one consistent vector family. For standalone work, use licensed inline assets or clear words. Avoid substituting text arrows, punctuation or emoji for interface icons, including navigation, close, expand and zoom. Check the rendered silhouettes, stroke, size and optical centering alongside the labels. Keep literal characters where they are content, such as a keyboard hint.
- Use real screens and output at a scale that reveals the meaningful detail. Compare the visual weight of the subject with its frame. Make crops and alignments intentional.

## Edit The Details

Look at an ordinary section and a busy interaction at reading size, then at several sections together. Small choices accumulate. Uppercase eyebrows, spaced-out monospace labels, square outlines, left accent bars and rules between every item can turn unrelated projects into the same technical panel. Judge the combination even when each choice seems defensible on its own.

- **Read labels and values together.** For a single field use the value as a heading or stack it under a quieter label. For several fields align terms and values in distinct columns. When space is tight, keep the stack or write a natural phrase. Avoid collapsing a pair into two adjacent strings on one baseline with only a gap, even on a phone. Keep necessary field labels, units, accessible names and status text.
- **Trace both ends of each line.** A separator should meet a boundary or align with a deliberate content inset. Check where a scrolling list meets a fixed header, especially with a visible scrollbar. Remove rules that spacing already explains. Start without left accent strips. Show selection through the row itself and keep keyboard focus distinct. Add another cue only for information still missing or a specific convention.
- **Look for repeated mannerisms.** Check section numbers, decorative dots, badges, leading icons, arrows after every link and punctuation used as ornament. Repetition can give a brand character or a control a predictable meaning. Keep square corners when they fit. Try letting the image or text sit directly on the page before drawing a box around it.

Hide the repeated treatment temporarily and compare the renders. Keep what improves comprehension, interaction or the intended character. Spend the freed space on a more legible example, better line breaks or a clearer relationship between elements. Avoid replacing one blanket treatment with another.

## Default Failures

These are signs to investigate, never a style ban. Keep a treatment the user requested, a chosen reference trait, an established convention or an element that carries the concept. Otherwise fix the cause.

- **Everything has the same importance.** Rows of interchangeable cards, chips around ordinary text and every section centered. Group related material, let comparable items share a grid and give a different kind of evidence a different form. Reserve control-like styling for controls, and status marks for states people scan.
- **Borrowed personality.** A reflex font or palette, sparkles for AI, circuits for software, device mockups and window dots without a purpose. Use the product's own language and artifacts.
- **Decorating an empty composition.** Ambient blobs, glows, grain, floating shapes, gradients on every title, excessive rounding and shadows, a reveal on every scroll. Turn the effects off. Fix weak hierarchy and give the subject presence before bringing back effects that make the idea stronger. Keep motion informative and respect reduced motion.
- **Unfinished assets.** Generic icons in place of evidence, a crude traced illustration, a miniature app screen or a collage of unrelated stock photos. Source, compose or draw a convincing subject. Use simple geometry for a precise diagram. Keep pictorial artwork only if it reads at the intended size.
- **Copy that fills slots.** Repeated promises, two-fragment slogans, an invented statistic, decorative reassurance lists or a changelog turned into sales copy. Write the concrete fact or action first. Remove lines that add nothing to the viewer's understanding.
- **Polite sameness.** A tasteful serif on ivory, a picture beside a headline, numbered explanations and a dark closing strip can be as interchangeable as a grid of glowing cards. Look for a revealing moment that changes the structure of this page. Changing only the palette, font or corner radius leaves the same template.

## Beyond The Browser

The references assume a current browser. Other media render less, and the medium's limits override the browser guidance:

- **HTML email.** Many mail clients drop web fonts, modern color functions, flexbox, grid, and most CSS outside inline styles. Lay out with tables, inline the styles, use hex colors and a system font stack, and keep the width near 600px. The message must still read with images blocked and in the client's dark mode. Test in the clients the audience uses.
- **Print.** Work in physical units, add bleed, commonly 3mm, to anything printed to the edge, keep images near 300 pixels per inch at their printed size, and proof color as [references/color.md](references/color.md) describes.

## Verification

Reserve time to inspect and revise before adding secondary polish. If you can render in a browser, use that same browser runtime for behavior checks. Capturing screenshots alone leaves the work unchecked.

1. **Render and look.** Inspect the opening, full scroll and important details on phone, intermediate and desktop layouts. Scroll to trigger lazy content and let fonts and transitions settle. Put the same populated state side by side at each layout change. Follow the selected object, its labels, evidence and controls through the reflow. Repair lost relationships even when nothing overflows. For a non-browser surface, view it at the intended size and duration.
2. **Critique before explaining.** Compare to the strongest relevant work you inspected. At thumbnail size, what owns the frame and does it convey the point? At actual size, inspect a crop of the busiest interaction and an ordinary section. Trace edges, read label and value pairs, check icons, focus and selection. Compare the middle and ending or next state as carefully as the opening. Identify the most visible gap in craft, usefulness or character. If the idea disappears on a phone or only works with an explanation, recompose.
3. **Operate it.** Actually follow the principal path to its destination, including keyboard and touch where applicable. For a working example, change its state and verify the visible result and reset. Open menus, tabs and galleries, then check scrolled and sticky states. Check a recovery path and focus return. A screenshot cannot verify a link, menu, form, demo or interaction. Stop before a real transaction or other unauthorized action. Check the whole tap area, including labels. At phone widths aim for 44px in each dimension, even on compact secondary buttons.
4. **Measure.** Use the project's tools or [scripts/inspect-ui.mjs](scripts/inspect-ui.mjs). From the project directory run `node <skill-path>/scripts/inspect-ui.mjs <url-or-html-file> --out <capture-dir>` when Playwright and Chromium are available. It resolves Playwright from the working directory or the script. Use `--browser-module <entry-file>` for another installed copy, `--themes light` or `--themes dark` for a single theme and `--full-page` for a second pass down a long page. Review the images and findings. Use available browser checks if the script cannot run. A clean report cannot judge composition or text baked into an image.
5. **Fix and inspect again.** Start with the biggest gap, including weak content or composition even when automated checks pass. View the changed render beside the draft. Check adjacent sizes, states and sibling components for the same defect. Revisit the original brief and each exclusion. Judge the final result on its own. If you can still name a visible problem you can fix, fix it before handing over. Report blocked checks and unresolved tradeoffs honestly.

### Details To Check

- Check the rendered fonts for actual text in browser developer tools. Chromium automation can use `CSS.getPlatformFontsForNode` on a heading and body text. The inspector's loaded list comes from `document.fonts` and can be empty for system fonts. A loaded web font can also lack a required glyph. Computed `font-family` only repeats the stylesheet, and `document.fonts.check()` can succeed for a nonexistent family.
- For social images, thumbnails, and posters, also view a copy scaled to about a quarter of its width. The main message must still read. On a 1080px-wide social canvas, no text that must be read is smaller than 36px.
- Blur or squint. The order in which things stand out should match the brief, with labels close to what they describe.
- Check contrast numerically on composited painted colors: at least 4.5:1 for all text below the large-text size, including labels, buttons, and captions, and 3:1 for text at least 24px (or 18.66px bold) and for meaningful non-text UI (icons that carry meaning, focus indicators, state marks, and any boundary that is the only thing showing a control or its state, in every mode). Logotypes, decorative text, decorative dividers/hairlines, disabled controls, and hover/pressed tints (where text and focus still hold) are exempt; use `prefers-contrast: more` to raise those exempt, decorative edges further on request.
- Check the smallest text, including labels inside diagrams, charts, and illustrations. Keep it at 12px or larger on screen; text that only works at full zoom is not working.
- Check each applicable state and variant, including hover, focus (confirm `:focus-visible` outlines are not clipped by `overflow: hidden`), active, disabled, read-only, empty, loading, error, overflowing content, and both themes when there is a dark mode (confirm dark captures actually adapt visually rather than staying light-only). Verify signifier-behavior honesty (static labels not styled as clickable pills or buttons) and check that hover/active/selected states never shift layout via `font-weight` or border-width changes.
- Check whether boundaries still express grouping or elevation and whether the ones that remain follow one consistent rule.
- Repeat the copy and detail checks across the whole result. Compare a typical section and its neighbors at actual size on desktop and phone. Preserve requested traits and remove accidental patterns.

## Presenting Decisions

Lead with the result. For substantial work, give the viewer a way to inspect it, explain the defining decisions briefly and name the references actually inspected. When matching a reference, report one concrete comparison from the render and any important deviation. Include relevant assumptions, asset origins and rights, checks performed and remaining limitations. Identify generated imagery and its model when known. For social images include the text hierarchy. Keep discarded options and routine checklists out unless requested.
