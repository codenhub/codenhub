---
name: design
description: Guides visual and interface design decisions in any medium, including typography and font choice, spacing and density, layout and alignment, hierarchy, color and palettes, contrast, interaction states, forms, navigation, accessibility, and interface transitions and micro-interactions. Use when building, restyling, or reviewing a UI, web page, component, form, flow, dashboard, landing page, app screen, email, slide, social media image or carousel such as an Instagram or Facebook post or story, thumbnail, poster, or video frame, when choosing fonts or colors, when adding UI animation, or when something looks generic, cluttered, off, or obviously AI-generated. Not for designing software, systems, APIs, data models, or features, or for writing specs, except for their visual interface.
---

# Design

Design is a set of decisions that make content easy to read, use, and remember for a particular audience in a particular medium. Every visual property, such as size, weight, space, color, position, and motion, tells the viewer something: what matters, what belongs together, and what to do next. A property that tells them nothing is decoration, and decoration applied by default is what makes generated work look generated.

The usual failure is not missing knowledge. It is choosing before reasoning: picking a font, a palette, or a style first, then pouring the content into it. Work the other way. Content and context decide the hierarchy, and the hierarchy decides type, space, and color. An idea for the whole surface comes from the content in the same way, as Direction describes.

## Existing Systems First

In a product with a design system, brand guide, or established screens, use its tokens, components, fonts, spacing, and motion. A screen that departs from the rest of the product reads as a bug, not as design. Apply this guidance to what the system leaves open, such as composition, hierarchy, density, and empty, loading, and error states. When following the system would ship an accessibility failure, such as text that fails contrast, use the nearest value from the system's own scale that passes, and report the problem so the system can be fixed for every screen. For other conflicts with this guidance, follow the system and report the problem instead of quietly working around it.

## Fitting The Request

The Procedure below is for a new surface or a restyle of a whole one. Do only the work the request needs, and say which steps you skipped:

- **A small change,** such as fixing spacing, restyling one component, or adding a state: keep the typeface, palette, and density already in use, apply the sections the change touches, and verify what you changed. Skip the typeface shortlist, the accent comparison, and Direction, and report only what changed and why.
- **A review:** render the work and run the checks in Verification on it. Report each problem with where it shows and the smallest fix for it, most damaging first, and say what works and should be kept. Do not redesign unless asked.
- **One decision,** such as a typeface or a palette: do the Context and Content steps as far as the decision depends on them, then the step for that decision.

## Procedure

1. **Context.** Establish the medium (screen UI, document, slide, social image, video, print), the viewing conditions (size, distance, seconds on screen, surroundings), the audience, and how often they see it. A tool used all day and a page seen once for ten seconds need opposite answers to most questions below. When the request leaves these open, infer them from the content and state the assumption. For a social media post, carousel, or story image, read [references/social.md](references/social.md) and [references/imagery.md](references/imagery.md) before starting; a post is closer to a poster than to a page.
2. **Content.** Work with real or realistic content before styling it. Placeholder text hides length, wrapping, and hierarchy problems. Rank it: the one thing the viewer must get first, what supports it, and what is reference. Most surfaces need three levels of importance or fewer; past that, levels blur together.
3. **Constraints.** Accessibility, platform conventions, languages and scripts, licenses, performance budgets, brand, and what the medium can render, as described in Beyond The Browser.
4. **Direction.** For a surface seen once or meant to be remembered, such as a landing page, hero, cover, poster, slide, or social image, look for the idea the surface is built around, as described in Direction. Screens people work in skip expressive direction and apply functional workspace craft instead, as described in [references/app-ui.md](references/app-ui.md).
5. **Type.** Choose type before color, since most of any interface is text. Read [references/typography.md](references/typography.md) before choosing a typeface, pairing fonts, building a type scale, or setting text for video or social media. When the typeface is not already set by the system or brand, shortlist at least three from at least two different constructions, judge them against the reference's criteria, and say why the winner beat the others.
6. **Space and layout.** Apply Hierarchy, Space And Layout, Separation, and Visual Language. Read [references/imagery.md](references/imagery.md) before choosing, generating, or placing photos, illustrations, icons, or emoji, and before deciding the work has none.
7. **Color.** Read [references/color.md](references/color.md) before building a palette, choosing an accent or working with a brand color, setting up dark mode, or choosing colors for status or data.
8. **Interaction.** When people operate the work, as in an app screen, a workspace, a form, a flow, a component, or an agent interface, read [references/app-ui.md](references/app-ui.md) and [references/interaction.md](references/interaction.md) to design its shell, progressive disclosure, keyboard ergonomics, states, and feedback alongside its looks. Read [references/motion.md](references/motion.md) before adding transitions, animations, or micro-interactions to an interface.
9. **Check.** Follow Verification below before presenting the work.

## Direction

The quiet, flat result the rest of this guidance produces is a default. Leave it when there is an idea to leave it for. Effects with no idea behind them are the decoration Default Failures describes, and they are what marks work as generated.

Look for the idea before deciding there is none. Write a few candidates, each one sentence that says what the viewer sees and which part of the content it comes from: the product doing its work, a real number at a scale that makes it felt, the material or the place, the shape of the process, or the name. "A route map that draws itself as the page scrolls, for a delivery planner" is an idea. "Premium", "modern", "bold", and "something cool" are requests for one.

Commit to a candidate only when all of these hold:

- **It is specific.** Put an unrelated product or subject into the sentence. When it still fits, it describes a category.
- **It carries the content.** With it, the viewer gets the main thing from the Content step sooner or remembers it longer. An idea that competes with that thing is decoration at a larger size.
- **You can build every part exactly.** Name the technique for each part: type, layout, real assets, and geometry or code you can define precisely. A part that depends on drawing you cannot do, an asset you do not have, or a technique you cannot test here is a guess.
- **You can look at it.** The environment can render the result, moving parts included, so Verification can run on it.

When a candidate passes, build it in full. Give it the scale, color, motion, and surface it needs, and drop each default that stands in its way. Read [references/effects.md](references/effects.md) before building it. A half-applied idea, such as a faint gradient behind an otherwise standard page, has the cost of both and the effect of neither. The direction changes the defaults, never the floor: contrast, legibility, reading order, the reduced-motion preference, and the interaction rules still hold.

When none passes, keep the default and make it strong: the hierarchy, the type, and one focal element from the content, as Hierarchy describes. Say that no idea passed and why, and name what would unlock one, such as product screenshots, photography, or a brand decision. A request for something striking does not change this. A strong plain page can take an idea later, when one exists; effects added without one have to be removed first.

## Hierarchy

Signal importance with the fewest and weakest means that work, in this order: position and reading order, space, size, weight, color, and only then decoration such as borders, backgrounds, shadows, and icons. Reaching for decoration first causes most generated clutter: a card, a badge, and a gradient where an extra line of space and a heavier weight would do.

- Use one signal per distinction, and make it obvious. Two sizes 2px apart look like a mistake, not a hierarchy. Add a second signal only when the first cannot do the job alone. Meaning carried by color is the exception: it always needs a second, non-color signal, such as an icon or a word.
- One element is large. Each level below it is clearly smaller than the one above, by a step the eye sees at once, and most text sits near the body size. When the headline, a date, and a price are all set large, the eye has three places to start and settles on none.
- One text style per level. Assign every piece of text to one of the levels from the Content step, and give pieces on the same level the same style: family, size, weight, case, and color. A piece in a treatment of its own, such as a tracked uppercase label, an italic lead-in, or a colored price, is a level the viewer has to rank. Six treatments on one surface read as a collage.
- Lay text out in reading order. Put what is read together in one block, aligned to one edge, in the order a person needs it, such as what, when, how much, and how to join. Information spread to the corners makes the eye hunt for it.
- Demote as often as you promote. Making secondary text smaller or lighter often fixes a page better than making the headline bigger.
- One primary action per view. When everything is emphasized, nothing is.
- Attention goes to what differs from its surroundings, not to what is loudest. Keep the field quiet so a modest difference is enough, and break a repeated pattern once, in one property, on the item that matters. The same accent on the headline, the icons, and a glow behind the button leaves the button nothing to differ by. See [references/color.md](references/color.md).
- Restraint is not the goal. Removing default decoration leaves room for one deliberate focal element taken from the content, such as a large real number, a product view, a diagram of how it works, or a striking headline. Make it big and finished enough to carry the surface; a timid visual with tiny labels is as weak as a decorative one.

## Space And Layout

- **Space is grouping.** Elements close together read as related. Space inside a group must be clearly smaller than space between groups; a label sits closer to its own field than to the previous field. Uniform spacing everywhere erases grouping, and is the most common reason a layout looks off without anyone being able to say why.
- **Density follows the task.**
  - Compact for repeated, expert, or scanning work: tables, dashboards, editors, admin tools, settings, and inboxes. People who use a screen daily want more of it visible and learn where things are; padding costs them scrolling.
  - Generous for one-time, first-impression, or single-decision moments: landing pages, onboarding, empty states, checkout, a hero, a slide, a poster. Space isolates the one thing and slows the reader down.
  - Most products mix both: compact content inside a generous page structure.
- **Use a spacing scale** such as 4, 8, 12, 16, 24, 32, 48, 64, 96, and choose a step by the relationship between elements, not by feel per element.
- **Step the gaps by level.** Within an item, between items, between groups, and between sections each need a clearly larger gap than the level below, roughly 1.5 to 2 times. A gap between groups that nearly matches the gap between sections makes the groups read as sections, and the section loses its outline.
- **Give parallel content parallel form.** Siblings at one level share a heading style, a heading position, and a layout pattern. When one group is two lists, the next a key-value table, and the next a block with its heading in a side column, each reads as a different kind of thing. Label every group at a level, or none of them.
- **Share a grid.** Siblings align to the same column edges. Columns that change proportions from one group to the next leave the eye no axis to follow.
- **Align to few edges.** Every distinct left edge is one more line the eye tracks. Left-align text people read. Center only short, standalone, symmetric content, such as a hero line, a slide title, or a button label.
- **Keep reading text between 45 and 75 characters per line.** Wider lines lose the reader on the return sweep; narrower ones break phrases apart.
- **Align optically.** Round shapes, icons, triangles, and punctuation need nudging to look aligned; trust the rendered result over equal numbers.
- **Design for the extremes.** Long names, empty lists, one item, a thousand items, a narrow phone, a wide monitor, and translated text. Translations often run about 30% longer than English, and short labels can double; when the target languages are known, test with them.

## Separation

Every line, border, background change, and shadow claims that space alone could not separate or group what is around it. Generated layouts make that claim everywhere: a hairline between every metric, row, and section, and a card with a border, a tinted background, and a shadow at once. Each boundary ends up drawn two or three times, and the result reads as noise.

- **Start with space, and make it carry the structure.** Removing a separator is right only when space, alignment, and headings still show what belongs together. If the structure disappears with the line, strengthen those first. Add a visible separator only where they cannot do the job: rows that must be tracked across a wide table, regions that meet edge to edge, such as a sidebar against content, layouts too dense to spare the space, and controls whose bounds people must see, such as inputs.
- **Never nest bordered containers.** An item inside a bordered card, panel, or device frame gets space or a slight background step, not a border of its own. A divider inside a bordered card is a second line drawing the same structure. Controls whose bounds people must see, such as inputs, keep theirs, and so do rows that must be tracked across a wide table.
- **One means per boundary.** A container is a border, a background change, or a shadow for elevation, not all three. A section break is space, a rule, or a background band, not a rule inside a band after a large gap. When choosing, prefer the weaker means: space, then a background change, then a line, then a shadow.
- **Choose the vocabulary once.** Decide how the whole surface separates and groups, then apply that everywhere it applies and nowhere else. A design built on lines can be excellent, as on code hosts, documentation sites, and crisp multi-pane workspaces, when every line is a consistent `1px` translucent edge marking a real structural boundary (a grid cell, a table axis, a pane edge) with zero doubled borders. The failure is a line placed wherever one could go.
- **Draw complete, honest shapes.** Lines describe structure. A top border on each card with no other sides, dividers between some items but not their siblings, and a rule shorter than what it separates all suggest a structure that is not there. Close the shape, use one continuous rule, or use space.

## Visual Language

A wireframe settles structure. Turning it into a surface means choosing the form each kind of element takes, and generated work chooses per element as it reaches each one: one hero ends up with a filled button, an outlined one, a ghost one with an icon, and one with a clipped corner, beside chips, a tilted device, and a striped divider. Decide the vocabulary before styling the first element, then reuse it everywhere.

- **One form per role.** Buttons come in at most three tiers, such as primary, secondary, and quiet, that share height, radius, padding, and type and differ only in fill and emphasis. Inputs, badges, cards, and images each get one treatment. A new variant needs a new meaning.
- **Size elements against each other.** Controls in one row share a height. Icons match the text beside them, about its line height, and center on the text's line rather than on their box. Button padding grows with the button's text, about twice as much across as up and down.
- **One icon set,** with one stroke weight and one size per context.
- **Show the product, not a prop.** A real screenshot, cropped to the part that matters and large enough to read, carries more than a drawn phone tilted in 3D with callout chips floating over it. When no real screen exists, design the screen itself flat and readable instead of drawing a device around a sketch.
- **A consistent pattern is a choice.** Products with strong design often use a pattern Default Failures lists, such as uppercase on every navigation label, saturated color, or cards, as their whole language. It works because it is applied everywhere it applies. The failure is a pattern used once by reflex, or several vocabularies on one surface. Repeating a pattern does not make it a language: a new design takes no pattern from Default Failures without the reason that entry asks for, and applying it to every section or slide multiplies the failure.

## Default Failures

Generated design converges on the patterns below. Each is wrong as a default, and some are right in a specific case. Use one only when that case applies, or when a direction that passed the checks in Direction calls for it, and be able to say why.

- **Lines wherever one fits.** Hairlines between every metric, row, and section; a rule under the header and above the footer; top-only borders on cards; bordered items inside bordered cards; a divider, a gap, and a background change at the same boundary. A landing section, a post, or a slide usually needs no lines at all. See Separation.
- **Chips and pills everywhere.** A rounded, bordered, or tinted label for the eyebrow, the plan badge, the discount, the step number, the code, and the status. A chip is for something a person can select or remove, such as a filter or a tag, or a status scanned down a list. Every other label is text, set with weight or color.
- **Monospace as seasoning.** Monospace for labels, dates, numbers, and metadata, to look precise or technical. Set numbers in the main face with tabular figures. Use monospace only for code and for strings people type or copy exactly, such as commands, IDs, and keys.
- **A card around everything.** A border, radius, and shadow around every section, metric, and paragraph. Cards are for discrete objects a person acts on or moves between, such as a product, a message, or a file. Separate sections with space and headings.
- **Soft, tinted, or wide shadows everywhere.** A shadow means elevation: something sits above the page, like a menu, dialog, or dragged item. Keep shadows small, neutral, and on few elements. Separate flat surfaces with a slight change in lightness.
- **Glow, neon, and gradients for energy.** Glow means emitted light, and gradient text and purple-to-blue backgrounds are the signature of generated UI. Use flat color. Use a gradient when it represents something, such as a range, light, or an existing brand asset.
- **Uppercase everywhere.** Small tracked-out labels above every heading, uppercase buttons, uppercase headers. Uppercase slows reading and loses word shapes. Reserve it for one level of very short labels, and track it out slightly.
- **Emoji as icons or bullets.** Emoji render differently on each platform, carry a tone you did not choose, and read as casual. Use one icon set with a consistent stroke and size, or no icon. A few emoji chosen for their art can suit casual work such as a social post, rendered as described in [references/imagery.md](references/imagery.md). Add icons where they speed recognition, such as navigation and repeated actions, not beside every heading.
- **Saturated everything.** Full-strength color on large areas, several accents competing. Saturation is emphasis; spend it on what should be noticed first.
- **The generated palette.** Generated work lands on the same few pairs of ground and accent whatever the subject: a cream ground with an orange, rust, terracotta, or copper accent, indigo or violet for anything technical, a near-black or slate ground with one bright accent, a cobalt or royal blue on cool gray, and deep green or teal. A framework's stock values, such as Tailwind's slate, zinc, and blue-700 hex codes, mark a palette as never chosen; build the ramps from the chosen hue instead. The structure is not the failure: neutrals with one accent is how most palettes are built, in a light or a dark theme, and a product that already has a dark theme keeps it. The failure is reaching the same pair by reflex, and avoiding one pair sends the reflex to the next. Test the choice by changing the subject: a ground and accent you would also have picked for an unrelated product were not chosen for this one. Without a brand color, choose the accent against the field: look at the colors that competitors or neighboring products in the same space use, pick one that differs from them and fits the content, and state in the deliverable which ones you compared and how the choice differs. When you can search the web or open those products, look at them before choosing. Only when they cannot be inspected, or there is no competitive field, state that limitation and choose a provisional accent from the content and audience; do not claim a comparison or distinctiveness. The provisional accent still avoids the pairs above and their near neighbors, such as oxblood, ochre, and brick, unless the content's own colors produce one. A mood such as "warm", "calm", or "technical" is not a reason for a hue: mood sets lightness and saturation, and those words fit any subject. See [references/color.md](references/color.md).
- **Category costume.** Motifs taken from the category instead of the product: hazard stripes for workplace safety, circuit boards and glowing chips for software, window-control dots on a code sample, sparkles for AI. Any competitor could wear them, so they say what kind of product this is and nothing about this one. Use the product's own screens, data, and words.
- **Accent words in headlines.** The last words or the second line of a headline in the accent color, repeated in every section. It spends the accent the primary action needs. Use it at most once, where the color is the brand's; rank a long headline with weight, or set its continuation in the secondary text color.
- **Generated copy.** Generated copy repeats a few constructions until they mark it: contrasts in the form "X, not Y" or "Less X. More Y.", two-fragment slogans such as "Your coffee. Every month.", lists of three joined by middots, and a small uppercase label above every headline. Use each at most once on a page, and only where it is the clearest way to say the thing. Write each line as a plain sentence first, and keep that version when it says the same.
- **Everything centered.** Centered paragraphs, forms, and grids of identical items. See Space And Layout.
- **The reflex font.** Inter, Roboto, or a system stack because it came to mind first, or a fashionable display face picked to avoid them. Either can be right; neither is right by default.
- **Large radius on everything.** Radius is a personality decision. Use one or two values, and nest them: an inner radius equals the outer radius minus the padding between them.
- **Decorative noise.** Blobs, grain, mesh gradients, floating 3D shapes, and frosted glass layered behind content that has no image of its own. Use real content as the visual, such as product screenshots, photos, or data, or let type and space carry the page.
- **Crude illustration.** A hand-drawn SVG of the subject, such as a loaf, a laptop, or a server, that reads as a blob or as a different object. A weak drawing costs more than no drawing. Keep one only when it reads as the thing at a glance at the viewing size; otherwise let type carry the piece, or use a simple, recognizable symbol.
- **Filler content.** Lorem ipsum, "John Doe", suspiciously round metrics, three identical feature columns of icon, heading, and sentence, and chips that state an adjective, such as "Fast and easy" or "Secure". Use realistic content in realistic, uneven amounts, and replace an adjective with the fact behind it, such as the time a task takes, or drop it.
- **Motion by default.** A fade-up on every section and a scale on every hover. Motion explains change: where something came from, what responded, what is loading. Use it there, keep it short, and respect the reduced-motion preference. See [references/motion.md](references/motion.md).

## Beyond The Browser

The references assume a current browser. Other media render less, and the medium's limits override the browser guidance:

- **HTML email.** Many mail clients drop web fonts, modern color functions, flexbox, grid, and most CSS outside inline styles. Lay out with tables, inline the styles, use hex colors and a system font stack, and keep the width near 600px. The message must still read with images blocked and in the client's dark mode. Test in the clients the audience uses.
- **Print.** Work in physical units, add bleed, commonly 3mm, to anything printed to the edge, keep images near 300 pixels per inch at their printed size, and proof color as [references/color.md](references/color.md) describes.

## Verification

Look at the output before presenting it. Most design failures are obvious in a rendered image and invisible in code.

- Render the work and view it at its real size. For UI, capture a narrow phone width, a tablet or split-screen width (`~768–1024px`), and a common desktop width. When Playwright is available, run [scripts/inspect-ui.mjs](scripts/inspect-ui.mjs) (`node scripts/inspect-ui.mjs <url-or-html-file>`) to capture light, dark, and `prefers-contrast: more` contact sheets and audit loaded fonts, horizontal overflow, `<12px` text, target sizes, accessible names, focus rings, and composited contrast automatically before visual review. For social images and video, view them at the size people meet them, such as a feed thumbnail on a phone.
- Confirm each chosen font rendered. Read the rendered font the browser's developer tools report for the text, or confirm `document.fonts` holds a face of that family with the status `loaded`. The computed `font-family` only repeats the stylesheet, and `document.fonts.check()` returns true for a family that does not exist. A face that failed to load renders its fallback, and the page still looks finished.
- When a direction was built, describe what the render shows before comparing it with the idea's sentence. When it still does not read as the idea after revising, return to the default and say so.
- For social images, thumbnails, and posters, also view a copy scaled to about a quarter of its width. The main message must still read. On a 1080px-wide social canvas, no text that must be read is smaller than 36px.
- Blur or squint at it. You should see a few distinct blocks, with clearly larger gaps between groups than within them, and the order in which things stand out must match the ranking from the Content step. Without reading, count the sections and the groups in each; if you cannot, the structure is not visible yet.
- Check that every heading and label sits closer to what it labels than to the item before it. Margins from different elements add up, so a title can end up nearer the previous description than its own.
- Check contrast numerically on composited painted colors: at least 4.5:1 for all text below the large-text size, including labels, buttons, and captions, and 3:1 for text at least 24px (or 18.66px bold) and for meaningful non-text UI (focus indicators, state marks, and any boundary that is the only thing showing a control or its state). Logotypes, decorative text, decorative dividers/hairlines, disabled controls, and hover/pressed tints (where text and focus still hold) are exempt; support `prefers-contrast: more` when subtle boundaries need to reach 3:1 on request.
- Check the smallest text, including labels inside diagrams, charts, and illustrations. Keep it at 12px or larger on screen; text that only works at full zoom is not working.
- Check every state and variant that exists: hover, focus (confirm `:focus-visible` outlines are not clipped by `overflow: hidden`), active, disabled, read-only, empty, loading, error, overflowing content, and both themes when there is a dark mode.
- Run an iterative polish pass: capture, list every defect most damaging first, fix them, and re-capture to verify rather than trusting a single edit.
- Remove each line, border, background change, and shadow in turn, in the render or in your head. Keep it only when grouping becomes unclear without it, then check that the ones that remain follow one consistent rule.
- Compare the result against Default Failures and remove each one that has no reason to be there. Read every line of copy and every small label as well, since these slip through most often: a pill or small label above the headline, a two-part slogan, a row of ticks or middot-separated reassurances under a button, a row of three invented statistics, and the same fact stated twice on one view.
- Read the colors' values. In a new palette, a hex code from a framework's default palette means the color was not chosen; in an existing system, keep its tokens as Existing Systems First says.
- When the work cannot be rendered, say so and name what was not checked.

## Presenting Decisions

When presenting the work, state the main decisions with one reason each: the direction, or that none passed, the typeface, the density, the accent color, where each image came from in plain words (supplied, generated with which model, or which library under which license; a generated image is never described as photographed or as taken from a library), for a social image the hierarchy plan from its Text Size steps, and any deliberate exception to Default Failures. One line each is enough. Stated reasons make the choices reviewable, and a choice with no reason to state was probably a reflex.
