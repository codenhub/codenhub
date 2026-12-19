# Websites And Landing Pages

## Contents

- Decide What Is Worth Showing
- Plan The Page
- Art Direct The Opening
- Build The Product Visual
- Prove It Honestly
- Write Like The Project
- Carry The Idea Through
- End Well
- Recompose For The Phone

## Decide What Is Worth Showing

Find the strongest reason someone would choose this project over what they use today, and the visible difference it makes in a real task. Build the page around that difference. A beautifully staged product doing something ordinary says nothing. Show the moment someone would switch for.

Read the brief as a visitor. Why did I come here? What can I see or try that makes the claim credible? What would stop me taking the next step? For each important claim, find a visible example and a source. Check the product, docs, release notes, routes, examples, brand files and public work. Edit that material for visitors.

- **Product.** Let a visitor recognize their task and see the result. Take one example through a meaningful change. A transit planner could show a missed connection, a revised route and a new arrival time for the same trip. Three unrelated dashboard screenshots lose the connection.
- **Developer tool or library.** Show the code someone writes and what it produces, side by side, at a size that reads. Pick the one call or command that captures the idea. A real terminal session or diff, set in good type and staged like a product shot, persuades more than a features grid.
- **Company or studio.** Help a buyer decide whether the team fits their problem. For a relevant project, show the constraint, a choice the team made, the work itself and a verifiable consequence. For instance, pair a booking flow with what staff see after a cancellation. Show which part of the problem the team took on and what the customer gets at handover. Tell the buyer what happens after contact. Identify the work accurately once, such as “Our prototype, shown with sample orders.” Keep notes about missing clients, assets or publication rights out of the public copy. If client material is unavailable, show public work in depth or ask what can be shared.
- **Physical product or place.** Establish material, scale, use and setting with deliberate art direction. A tight crop of a joint can explain construction. A person using the piece can explain size. Decide which question the opening image should answer.
- **Editorial, documentation or catalog.** Make the subject, scope and routes into the content easy to scan. Show useful titles, dates, extracts, filters or comparisons. A large promotional introduction can get between a returning reader and the work.

A README is source material, not a page outline. Its comparison with other tools, testing matrix, implementation caveats and roadmap rarely belong on a homepage. Keep technical detail in the docs and link to it.

## Plan The Page

Start with the smallest page that makes the case. For each section, write the visitor question, the evidence that answers it and its form. Two rows from a plan for a code-review tool:

| Visitor question             | Evidence and form                                                 |
| ---------------------------- | ----------------------------------------------------------------- |
| Is it better than my linter? | Two real findings at readable size, each beside the line it flags |
| Should I trust it?           | The repository, license, supported platforms and release record   |

The plan is a format, not an outline to fill. Its rows come from your project's questions, and the same sample world runs through every visual. Choose the form that makes each answer easiest to see. Change form when the question changes, and repeat a layout when visitors benefit from comparing. Mark the peaks. Usually the opening and one later moment carry the most visual weight, with quieter stretches between them. A page where every section has the same weight reads as a list.

Keep the page as short as its argument allows. A one-purpose utility may finish in a single working example. For a site with depth, let people move from overview to real detail and back. Check direct entry, the mobile menu, in-page anchors and the destination of each call to action. Use existing routes or implement the requested destinations. Omit dead links.

## Art Direct The Opening

Think of the header, words, action and visual as one composition. Decide which element owns the space, what leads into it and where the next section begins. Plan the crop and the actual headline breaks together. One element dominates. When the visual leads, the headline can be moderate, and when the statement leads, the visual supports it. Two competing giants cancel each other. These are some of the ways an opening can work. Choose by the material and the point, not by habit:

- **Product-led.** The product view takes most of the frame, large enough to read, with the words and action close to it, so the view starts in the first screen. This is the default for a product with an interface. The best software pages give most of their first view to one high-fidelity render of the real product.
- **Statement-led.** One line of type at a scale that owns the frame, with the real words, tuned breaks and generous space. It works when the words carry the idea and the product is hard to show.
- **Object-led.** A photograph or rendered object at large scale, cropped with intent. A physical thing can stand in for a word in the headline.
- **Demonstration-led.** A small working demo is the opening. It must look finished at rest, explain itself without instructions and survive on a phone.

For a music archive, the same recording could lead with a full-bleed annotated sleeve, a playable excerpt with a transcript that follows it, or a dense index of performances with the current one expanded. Choose according to the visitor's intent, the material and accessibility. A new effect on an unchanged template rarely changes what someone sees.

Study why strong examples work, then decide what **your** project can put in that space. Avoid reproducing someone else's signature artwork. If a studio built the interface for an exhibition, a beautiful photo of the gallery might read as an ad for the exhibition. Show the studio's actual contribution.

- **Compose the negative space.** Check an ordinary laptop viewport and a phone. If stacked introductory copy leaves only the rim of the important image visible, edit or rearrange it. If one column ends far above its partner, check whether the open space directs attention or strands the action. Test a different relationship between the subjects before adding filler.
- **Make the static frame count.** Look at the first paint, a mid-transition frame, the settled state and reduced motion. The value, evidence and next action must survive without effects.

## Build The Product Visual

The product visual decides whether a page looks professional. Give it the most time of anything on the page.

- **Source it.** Capture the running product with safe sample content when you can. When it cannot run in your environment, rebuild the view in HTML and CSS from the project's source: its tokens, fonts, icons, component structure and real strings. A faithful reconstruction is the product. Generic gray rectangles are a wireframe, and a wireframe is not evidence. Make a static reconstruction `inert` and hide it from assistive technology behind a one-sentence text alternative, so keyboard and screen reader users do not wander through a toolbar that does nothing. A working demo stays operable and says what it does. When a visitor could mistake it for a live capture, say once, in one place, that it is rebuilt with sample content, rather than hedging under every figure.
- **Write a sample world.** Invent one small, coherent situation and carry it through every visual on the page: a team, a few people with plausible names, real-looking files, dates and messages that relate to each other. A mail client shows one person's inbox on one Tuesday. A finance tool shows one company's quarter. Never use Acme, John Doe, lorem ipsum or sequential numbering.
- **Pick the moment.** Show the product in the middle of the task, at the instant that makes its idea visible: a menu open, a change highlighted, a result arriving. The empty state and the settings page do not sell anything.
- **Set it at true size.** Text inside the visual should be readable at its displayed size, 12px or larger. When the full view would shrink it further, crop to the region that matters or show a part of the interface at full size instead of the whole at a quarter.
- **Stage it for reading.** Choose the crop, ground and framing that make the revealing detail easiest to see. A tone a step away from the page separates the view from a similar background. A bleed or a crop by the fold focuses it. A related panel layered over it can show cause and effect. Use each only when it improves that reading, and keep any shadows consistent with one light source.
- **Vary it down the page.** After the opening, each feature gets a fragment: one component, one state change, one close crop at a larger scale. Do not show the full screen again with a new caption.
- **Check it alone.** View the visual by itself at actual size. Would the product's own designers be proud of the screen? A functional sketch can explain a mechanism and still look unfinished. Invest in its detail before adding another section.

## Prove It Honestly

Proof that is invented damages trust more than none. A new or open-source project with no customers still has evidence:

- The source code, its license and a link to the repository.
- What it runs on, what it requires and how it installs, shown as the real command.
- Measurements you can reproduce, with what was measured and how.
- Design decisions and their reasons, in the project's own words.
- The release history, the specification or tests it conforms to, and its status, stated plainly. “Early, Windows only” is a fact a visitor can plan around.
- Real words from real users, with permission.

Never fabricate a statistic, logo wall, testimonial, star rating or download count. Mention a relevant limitation beside the decision it affects, not as a list of missing features.

## Write Like The Project

Say what people get, in words they use. Each line has one job. The headline names the idea, the next line makes it concrete and the action says what happens on click. Write from the project's own material: its terms, its decisions, its sample world. Generic promises such as “fast”, “simple”, “powerful” or “built for teams” could appear on any page and prove nothing.

- Keep headlines short enough to read at a glance, usually under ten words.
- Let the visual argue and keep the words short. A section usually needs one heading line and a sentence or two. When its text takes longer to read than its visual takes to understand, cut the text or move the mechanism to the docs. A page that explains everything at the same volume reads as a manual.
- Set reading text in near-full contrast at a comfortable size. Reserve gray for secondary metadata, not for the paragraphs that carry the argument.
- Replace slogan shapes, such as “One X. Every Y.”, three-word fragments, rhetorical questions and “no X, no Y, just Z”, with a sentence that states a fact or a consequence.
- Cut reassurance captions under buttons, eyebrows that repeat the heading and taglines on every section.
- Read the headings in order. They should tell the story by themselves. Parallel headings can be good writing. One slogan shape stamped on every section is not.
- Rewrite internal descriptions in the visitor's language. A spec's precision belongs in the docs.

## Carry The Idea Through

Inspect a reduced full-page capture. Mark the visual peaks, quieter stretches and transitions. If every section has the same visual weight, shift density, lightness, scale or medium at a turn in the story. Keep a recognizable thread, such as the same sample world changing state, a recurring crop, a graphic shape from the concept, a type treatment or an editorial voice. Let its use evolve.

- Follow an overview with a revealing detail. Move from demonstration to comparison when the question changes. Use a grid when people benefit from comparing peers.
- Scroll once without interacting. Does the most persuasive example depend on finding a tab, hover or carousel? Make the important evidence visible or give a clear invitation to reveal it. Then hide the copy. At each return to an image, what becomes visible that was unclear before? Cut duplicate crops and screenshots.
- Read everything between the headings. Merge repeated points. If the visitor has already seen a working demonstration, replace a step-by-step retelling with the result or end there. If a section could appear on a competitor's site unchanged, replace the generality with an artifact or a specific choice.
- Check small details at actual size. Tune headline measure, widows, punctuation, baseline alignment, icon weight, optical margins, image edges and the space where sections meet. Watch for tiny captions, unrelated controls floating in a gap and unbalanced columns.
- Compare two adjacent sections without their eyebrows, counters, accent strips or dividers. If the hierarchy collapses, improve the headings, spacing or subject before restoring useful cues.

## End Well

Give a substantial page an ending that follows from the evidence: the action, restated with what happens next, beside a last piece of the sample world or the concept. A generic dark band saying “Ready to get started?” is not an ending. Keep the footer as small as the site: the links that exist, the license or legal line, and nothing invented to fill columns. Check that footer links point somewhere different from each other.

## Recompose For The Phone

Compose each product visual for the phone as its own picture, not the desktop one shrunk or cut off at the edge. Preserve the point of the visual. A 1440px workspace scaled into 350px turns a readable 16px label into roughly 4px. Crop to the operative region, split a sequence, replace an overview with a close-up or render the key detail natively. If the phone sequence already demonstrates the task, omit the miniature desktop repeat. Keep the label and its evidence together. Describe necessary information in accessible text and offer the full view when useful.

Reconsider the action for this device. Can someone actually use it here? For a desktop-only tool, let phone visitors explore a sample or read a guide and make platform limits clear where the choice happens. Inspect crops for clipped sentences and lost context, especially at the narrowest size.

Check that the first meaningful image or line arrives in time, controls fit the hand, sticky elements leave room and motion never hides the message. Operate a demonstration from a normal scroll position. After starting it or opening a dialog, check the outer viewport as well as any embedded frame. Keep the change and its controls, including the way back, visible together. Verify every section, including lazy media, the final action and navigation.
