# Color

## Contents

- Roles Before Swatches
- Neutrals
- Accent And Brand
- Choosing A Hue
- Building Scales
- Color Theory As Reasoning
- Color For Attention
- Contrast And Accessibility
- Dark Mode
- Status And Data Colors
- Color Across Media

## Roles Before Swatches

Define colors by the job they do, not by how they look in isolation:

- **Surfaces:** the page background and one to three raised or recessed surfaces.
- **Text:** primary, secondary, and disabled.
- **Lines:** borders and dividers, subtle and strong.
- **Accent:** the primary action, selection, links, and focus.
- **Status:** success, warning, danger, and info, only where those states exist.

Build the neutrals first; they cover most of any surface. Then add one accent, then status colors as needed. A palette that starts with five brand hues has nothing left to say what is important.

## Neutrals

- Tint neutrals slightly toward a hue, usually the accent's or a warm or cool direction, to give the palette character. In OKLCH, a chroma around 0.005–0.02 reads as gray with a temperature, not as color.
- Pure black text on pure white is harsh on large reading surfaces; a near-black and an off-white soften it while keeping contrast high. Small interface text is fine at full contrast.
- Separate surfaces with small lightness steps, a few percent, before reaching for borders or shadows.
- Mark secondary text with one change, usually a lighter color. Stacking smaller, lighter, and italic overshoots. Check that it still passes 4.5:1.

## Accent And Brand

- Use one accent for action and selection. If links, buttons, icons, headings, and backgrounds all carry it, it stops marking anything.
- A brand color is not automatically an interface color. A color chosen for a logo may fail contrast as a button fill, or be too saturated for large areas. Derive lighter and darker steps from it, use it at full strength in small doses such as the logo, the main action, and one highlight, and use a tint or shade wherever contrast requires it.
- When the brand color fails contrast against white text in every usable shade, use dark text on it, or keep it as a decorative color and choose a related, darker accent for actions.
- Before introducing a second accent, check whether a lighter or darker step of the first would do the job.

## Choosing A Hue

When no brand exists, choose the accent against the field: note the colors that competitors or neighboring products in the same space use, then pick one that differs from them and fits the content and the audience. State which ones you compared and how the choice differs. When you can search the web or open those products, look at them before choosing. Only when they cannot be inspected, or there is no competitive field, state that limitation and choose a provisional accent from the content and audience; do not claim a comparison or distinctiveness.

Choosing a hue by mood lands on the pairs that mark work as generated: a cream ground with an orange, rust, terracotta, or copper accent, indigo or violet for anything technical, the purple-to-blue gradient, a near-black or slate ground with one bright accent, a cobalt or royal blue on cool gray, and deep green or teal. A framework's stock palette, such as Tailwind's slate, zinc, and blue hex values, is the same reflex in code. The structure this file teaches, tinted neutrals with one accent in a light or a dark theme, is not the failure. The failure is reaching the same pair whatever the subject is. Test the choice by changing the subject: a ground and accent you would also have picked for an unrelated product were not chosen for this one. Mood is a reason for lightness and saturation, as below, and never for a hue.

- Hue associations are weak and cultural. Blue reads as trust and is the most common choice, so it differentiates least; green reads as growth, money, or go; red reads as danger or urgency in many places and as luck in others. Use them as one input, not a rule.
- Saturation and lightness carry more meaning than hue. Muted and darker colors read as serious, calm, or premium; bright, saturated colors read as energetic and young, and as cheap when they cover everything.
- Check the conflicts. An accent in the same hue family as danger or success makes ordinary buttons look like warnings or confirmations.

## Building Scales

- Build ramps in OKLCH or OKLab, where equal steps in lightness look equal. In HSL, yellow and blue at the same lightness value differ hugely in how light they look, so ramps built there come out uneven.
- Hold the hue, step the lightness evenly, and reduce chroma toward the lightest and darkest steps, where high chroma falls outside the screen's gamut and looks garish.
- Watch for hue drift: some hues shift as they lighten or darken, such as blue toward purple. Correct the hue per step until the ramp reads as one color.
- Use about 10–12 steps per ramp, and map steps to roles consistently: the lightest for backgrounds, the next for subtle fills and borders, a middle step for the solid accent, and the darkest for text in that hue.
- Separate **primitive tokens** (raw palette steps) from **semantic tokens** (`surface.canvas`, `surface.raised`, `text.primary`, `border.subtle`, `accent.solid`) and **component tokens**. For user-customizable or multi-theme apps, derive the full semantic surface/border/text set mathematically in OKLCH from 2–3 base inputs (background, accent, contrast) with enforced WCAG/APCA contrast floors and chroma clamping so customization cannot produce unreadable themes.
- Modern browsers support `oklch()` in CSS. Add sRGB fallbacks only when the project's supported browsers require them, and use hex values where the output is not a browser, such as HTML email.

## Color Theory As Reasoning

Use color theory to predict what a combination will do, not as a recipe.

- **Value first.** The lightness structure carries the image. Convert the design to grayscale: if the hierarchy fails in gray, color will not fix it.
- **Harmony schemes are vocabulary.** Complementary, analogous, and triadic schemes describe palettes; they do not make one good. Most strong palettes are one hue family plus neutrals plus one contrasting accent.
- **Temperature.** Warm colors advance and cool colors recede. A warm accent on cool neutrals stands out without needing much saturation.
- **Simultaneous contrast.** A color looks different on different backgrounds. Check the accent on every surface it sits on.
- **Proportion.** A rough 60/30/10 split between the dominant color, a secondary color, and the accent is a useful check that one color leads. It is not a target.

## Color For Attention

The eye goes to what differs from its surroundings, not to the brightest thing on the screen.

- **Quiet the field first.** On low-chroma neutrals, a moderately saturated accent is enough to stand out. On a page that is saturated everywhere, nothing stands out, and the accent needs a glow to compete; that is how glows get added.
- **Budget the accent.** Spend it where the eye should land first, usually the primary action or the one number that matters. Every other use, such as a word in the headline, the icons, a border, or a tinted section, takes attention from that place. Count its uses on a screen; past a handful, it no longer marks anything.
- **Differ in lightness before hue.** Lightness contrast is seen first, survives small sizes and grayscale, and works for color-blind viewers. Temperature comes next: a warm accent on cool neutrals, or a cool one on warm neutrals, stands out at low saturation. Two hues at the same lightness barely separate.
- **Break a pattern once.** In a row of like items, the one that differs, such as the filled plan among outlined ones, draws the eye. Change one property on one item. Two exceptions compete, and a pattern broken in every row stops being a pattern.
- **Demote to promote.** Gray the supporting text and mute secondary images, and the accent can stay modest. A long headline set in two tones, the statement in the text color and its continuation in the secondary text color, ranks the sentence without spending the accent.

## Contrast And Accessibility

- **WCAG 2 thresholds & exemptions:** measure pairs on composited painted colors: 4.5:1 for all text below the large-text size, including labels, buttons, and captions; 3:1 for text at least 24px or at least 18.66px bold; 3:1 for meaningful non-text UI, such as icons that carry meaning, focus indicators, state marks (checkmarks, switch knobs), and any boundary that is **"the only thing"** showing a control or its state exists (e.g., an unchecked checkbox needs 3:1; a labeled button's border does not). Logotypes, purely decorative text, incidental photo text, decorative dividers/hairlines, and hover/pressed tints (where text and focus ratios still hold) are exempt. For long reading, aim for 7:1.
- **Increased contrast (`prefers-contrast: more`):** a boundary that is the only thing showing a control, such as a text input's edge, needs 3:1 in the default theme too; a media query is not a substitute. Decorative hairlines and dividers may stay subtle by default, and `prefers-contrast: more` raises them to at least 3:1 when requested.
- **APCA as a second opinion.** The WCAG 2 formula misjudges some pairs, especially light text on dark backgrounds and mid-tone colors. Where it is available, check with APCA as well, aiming for about Lc 75 for body text, Lc 60 for other content text, and Lc 45 for large headings. Meet WCAG 2 wherever it is a legal or contractual requirement.
- **Never color alone.** Pair color with text, an icon, a pattern, or position wherever it carries meaning. About 8% of men of Northern European descent have a color vision deficiency, most often red-green. Check the work with a color-blindness simulation.
- **Disabled elements** are exempt from contrast requirements, but should still be visible enough that people can tell the element exists.

## Dark Mode

- Do not invert. Rebuild the palette for dark surroundings.
- Use near-black surfaces tinted like the neutrals (`OKLCH L` ~0.13–0.24 across tiers rather than flat `#000`), except for true-black designs aimed at OLED screens.
- Show elevation with small lightness steps (`+2–5%` `L` per tier) paired with `1px` translucent white borders (`oklch(1 0 0 / 0.08–0.12)`) and optional subtle top-edge highlights (`inset 0 1px 0 oklch(1 0 0 / 0.06)`). Floating overlays (popovers, menus, dialogs) still need deep dark drop shadows _plus_ a crisp translucent border so they separate cleanly over busy panes.
- Replace bright light-mode pastel status badges with low-opacity tinted dark fills (e.g., `12–18%` opacity over the dark surface) and bright, contrast-checked foreground text.
- Dim bright white-ground product screenshots or light embeds gently (`brightness(0.92)` or subtle framing) so they do not glare against dark surfaces.
- Lower the saturation and raise the lightness of accents. Saturated colors vibrate against dark backgrounds.
- Use off-white text, around 90% lightness, not pure white, and consider one weight lighter for body text.
- Check every color pair again. Contrast does not carry over between themes.

## Status And Data Colors

- **Status:** follow convention, which is red for danger, amber for warning, green for success, and blue for info. Keep status colors visibly distinct from the accent, and pair each with an icon or label.
- **Categorical data:** colors that differ in lightness as well as hue, so they still separate in grayscale and for color-blind viewers. Past six to eight categories, color stops working; label directly or group instead.
- **Sequential data:** one hue, ramped in lightness.
- **Diverging data:** two hues meeting at a neutral midpoint that means something, such as zero or the average.

## Color Across Media

- **Video and social media:** compressed, shown on uncalibrated phones, and seen in a feed beside other content. Use strong lightness contrast and few colors. Avoid fine colored detail and thin saturated red, which video compression smears.
- **Print:** the CMYK gamut is smaller than a screen's. Saturated RGB blues, greens, and oranges print dull, so convert and proof before committing to them.
- **Projected slides:** projectors wash out contrast and shift color. Use stronger contrast than on screen, and avoid light text on mid-tone backgrounds.
