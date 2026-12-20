# Inspect UI Options

The inspect-ui script resolves Playwright from the working directory or the script.

- `--browser-module <entry-file>` uses another installed copy of Playwright.
- `--themes light` or `--themes dark` captures a single theme.
- `--full-page` captures a long page whole.

The script scrolls through the page first, so sections revealed on entry render. Content that hides again when it leaves the viewport, an animated SVG image that stops while off-screen, or a page that scrolls an inner element instead of the window needs viewport captures at several scroll positions. Check one before you treat a half-drawn frame as a defect.

The script prints its full usage, with every option and default, when run without a target.
