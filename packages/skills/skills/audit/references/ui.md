# Auditing A User Interface

These checks add to the questions every audit asks.

Check rendered behavior, keyboard and focus flow (visible `:focus-visible` in every supported theme, focus moving into and returning from overlays, topmost-only `Escape` layering), non-happy states (empty, loading, error, overflowing), horizontal overflow and `320px` reflow breakage, undersized or crowded interactive targets (`<24px` desktop, `<44px` touch), missing `prefers-reduced-motion` handling, dark-mode visibility and contrast (including pages claiming dark support that stay light-only), destructive-action safety, hover or live-update layout shift, and WCAG contrast on composited painted colors—respecting exemptions for disabled controls, hover or pressed tints where text and focus hold, and decorative hairlines.

Report only verified usability or accessibility failures with concrete user impact; never report ungrounded aesthetic preferences.
