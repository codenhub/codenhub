import { expect, test, type Locator } from "@playwright/test";

/**
 * Ends the entrance and stack-push animations of every toast `toasts` matches, so a position read
 * afterwards is where each toast settles. Waiting for them instead is not enough: a busy machine
 * slowed Firefox's animation clock until a 400 ms entrance outlasted a 5 s assertion
 * (codenhub/codenhub#896).
 */
async function settle(toasts: Locator): Promise<void> {
  await toasts.evaluateAll((elements) => {
    for (const element of elements) {
      for (const animation of element.getAnimations()) {
        animation.finish();
      }
    }
  });
}

test("renders accessible toast controls within the viewport", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Dismiss Button").check();
  await page.locator("#check-auto-dismiss").uncheck();
  await page.getByRole("button", { name: "Success Toast" }).click();

  const toast = page.locator(".toaster-toast");
  await expect(toast).toContainText("Changes saved successfully");
  const dismissButton = toast.getByRole("button", { name: "Dismiss toast" });
  const box = await dismissButton.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(24);
  expect(box?.height).toBeGreaterThanOrEqual(24);
  await settle(toast);
  const toastBox = (await toast.boundingBox())!;
  expect(toastBox.x + toastBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("gives a dialog room for its text and keeps the page behind it legible", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Confirm Dialog" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  const layout = await dialog.evaluate((element) => {
    const container = element.querySelector<HTMLElement>(".toast-dialog-container")!;
    return {
      width: container.offsetWidth,
      gap: getComputedStyle(container).rowGap,
      backdrop: getComputedStyle(element, "::backdrop").backdropFilter,
    };
  });
  expect(layout.width).toBe(448);
  expect(layout.gap).toBe("16px");
  expect(layout.backdrop).toBe("blur(2px)");
});

test("keeps toasts at the viewport corner and clickable while a dialog is open", async ({ page }) => {
  await page.goto("/");
  // A toast that never dismisses itself: one that does is gone by the time a busy machine gets to
  // look for it, which read as a toast lost to the dialog (codenhub/codenhub#934).
  await page.getByRole("button", { name: "Show Persistent Loader" }).click();
  await page.getByRole("button", { name: "Confirm Dialog" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();

  const toast = page.locator("dialog .toaster-toast");
  await expect(toast).toBeVisible();
  // Hit testing skips inert content and finds whatever covers a point, so
  // this shows the toast is above the backdrop and can take a click. The
  // animations are ended on each try for the reason `settle` gives.
  await expect
    .poll(() =>
      toast.evaluate((element) => {
        for (const animation of element.getAnimations()) {
          animation.finish();
        }
        const box = element.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return {
          isHit: element.contains(hit),
          rightGap: Math.round(window.innerWidth - box.right),
          bottomGap: Math.round(window.innerHeight - box.bottom),
        };
      }),
    )
    .toEqual({ isHit: true, rightGap: 16, bottomGap: 16 });
});

test("names dialogs and prompt input programmatically", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Prompt Dialog" }).click();

  const dialog = page.getByRole("dialog", { name: "Enter new workspace namespace:" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Enter new workspace namespace:" })).toBeFocused();
});

// Focus returns to the trigger while the key is still down, so an Enter left to
// its default action would press the trigger and open the prompt again.
test("submits a prompt with Enter without reopening it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Prompt Dialog" }).click();
  const dialog = page.getByRole("dialog", { name: "Enter new workspace namespace:" });
  await expect(dialog).toBeVisible();

  await dialog.getByRole("textbox").press("Enter");

  // The toast itself, not the hidden live region that repeats its text and
  // holds it by the time a slow run first looks.
  await expect(
    page.locator(".toaster-toast").filter({ hasText: "Namespace registered: my-organization" }),
  ).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("dismisses a dialog from its visual backdrop", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Confirm Dialog" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  await page.mouse.click(2, 2);

  await expect(dialog).not.toBeVisible();
});

test("propagates a live styles color customization to a toast", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Success Toast" }).click();
  const toast = page.locator(".toaster-toast");
  await expect(toast).toBeVisible();

  const before = await toast.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.evaluate(() => document.documentElement.style.setProperty("--color-success", "rgb(255, 0, 255)"));
  await expect.poll(() => toast.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(before);

  await page.evaluate(() => document.documentElement.style.removeProperty("--color-success"));
});

test("colors a toast from a --toast-color-* property a consumer sets", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Success Toast" }).click();
  const toast = page.locator(".toaster-toast");
  await expect(toast).toBeVisible();

  await page.evaluate(() => document.documentElement.style.setProperty("--toast-color-success-bg", "rgb(255, 0, 255)"));
  await expect.poll(() => toast.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 0, 255)");

  await page.evaluate(() => document.documentElement.style.removeProperty("--toast-color-success-bg"));
});

test("a toast's own presentation class overrides an inherited one", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Success Toast" }).click();
  const toast = page.locator(".toaster-toast");
  await expect(toast).toBeVisible();

  const withoutGhostAncestor = await toast.evaluate((el) => {
    el.classList.add("solid");
    return getComputedStyle(el).backgroundColor;
  });

  const withGhostAncestor = await toast.evaluate((el) => {
    document.body.classList.add("ghost");
    const value = getComputedStyle(el).backgroundColor;
    document.body.classList.remove("ghost");
    return value;
  });

  expect(withGhostAncestor).toBe(withoutGhostAncestor);
});

test("resolves theme against a nested light/dark section, not just the root", async ({ page }) => {
  await page.goto("/");
  // The playground's own FOUC-prevention script sets an inline `color-scheme`
  // on <html>, which otherwise outranks a `.dark` class's stylesheet rule --
  // matching it here is how a themed page actually sets its root theme.
  await page.evaluate(() => {
    document.documentElement.classList.add("dark");
    document.documentElement.style.colorScheme = "dark";
  });
  await page.getByRole("button", { name: "Success Toast" }).click();
  const toast = page.locator(".toaster-toast");
  await expect(toast).toBeVisible();

  const darkBackground = await toast.evaluate((el) => getComputedStyle(el).backgroundColor);
  const lightNestedBackground = await toast.evaluate((el) => {
    document.body.classList.add("light");
    document.body.style.colorScheme = "light";
    const value = getComputedStyle(el).backgroundColor;
    document.body.classList.remove("light");
    document.body.style.colorScheme = "";
    return value;
  });

  expect(lightNestedBackground).not.toBe(darkBackground);
  await page.evaluate(() => {
    document.documentElement.classList.remove("dark");
    document.documentElement.style.colorScheme = "";
  });
});

test("draws a visible edge on an edged dialog button", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => document.body.classList.add("edged"));
  await page.getByRole("button", { name: "Confirm Dialog" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const primaryButton = dialog.getByRole("button").first();
  const borderWidth = await primaryButton.evaluate((el) => Number.parseFloat(getComputedStyle(el).borderWidth));
  expect(borderWidth).toBeGreaterThan(0);

  await page.evaluate(() => document.body.classList.remove("edged"));
});

test("announces toasts through hidden live regions that exist before their text", async ({ page }) => {
  await page.goto("/");
  // Records, at the moment each region is first observed, whether it already
  // held text: assistive technology misses text that arrives with its region.
  await page.evaluate(() => {
    const seen = new Map<string, number>();
    (window as unknown as { regionTextWhenSeen: Map<string, number> }).regionTextWhenSeen = seen;
    new MutationObserver(() => {
      document.querySelectorAll("[data-toast-announcer]").forEach((region) => {
        const key = region.getAttribute("data-toast-announcer")!;
        if (!seen.has(key)) {
          seen.set(key, region.textContent!.length);
        }
      });
    }).observe(document.body, { childList: true, subtree: true });
  });

  await page.getByRole("button", { name: "Success Toast" }).click();
  await page.getByRole("button", { name: "Error Toast" }).click();

  const polite = page.locator('[data-toast-announcer="polite"]');
  const assertive = page.locator('[data-toast-announcer="assertive"]');
  await expect(polite).toHaveAttribute("aria-live", "polite");
  await expect(assertive).toHaveAttribute("aria-live", "assertive");
  await expect(polite).toContainText("Changes saved successfully");
  await expect(assertive).not.toHaveText("");

  const textWhenSeen = await page.evaluate(() =>
    Object.fromEntries((window as unknown as { regionTextWhenSeen: Map<string, number> }).regionTextWhenSeen),
  );
  expect(textWhenSeen).toEqual({ polite: 0, assertive: 0 });

  const box = await polite.boundingBox();
  expect(box?.width ?? 0).toBeLessThanOrEqual(1);
  await expect(page.locator(".toaster-toast").first()).not.toHaveAttribute("role", /.*/);
});

test("keeps its fallback presentation classes below a layered rule on the page", async ({ page }) => {
  await page.goto("/");
  // Mirrors @codenhub/styles: a checked control sets `--ui-fill` from its
  // utilities layer, and toaster's page-wide `.soft` fallback must not win.
  const fill = await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "@layer utilities { .layered-probe { --ui-fill: 100%; } }";
    document.head.append(style);
    const probe = document.createElement("div");
    probe.className = "soft layered-probe";
    document.body.append(probe);
    const value = getComputedStyle(probe).getPropertyValue("--ui-fill").trim();
    probe.remove();
    style.remove();
    return value;
  });
  expect(fill).toBe("100%");
});

test("gives every toast in a stack the same width, within a narrow viewport", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Success Toast" }).click();
  await page.getByRole("button", { name: "Error Toast" }).click();
  await page.getByRole("button", { name: "Info Toast" }).click();
  const toasts = page.locator(".toaster-toast");
  await expect(toasts).toHaveCount(3);

  // offsetWidth ignores the entry animation's transform.
  const widths = await toasts.evaluateAll((elements) =>
    elements.map((element) => (element as HTMLElement).offsetWidth),
  );
  expect(new Set(widths).size).toBe(1);
  expect(widths[0]).toBeGreaterThanOrEqual(320);

  await page.setViewportSize({ width: 320, height: 640 });
  const narrow = await toasts.evaluateAll((elements) =>
    elements.map((element) => (element as HTMLElement).offsetWidth),
  );
  narrow.forEach((width) => expect(width).toBeLessThanOrEqual(320 - 2 * 16));
});

test("restores focus to the trigger after dismissing a focused toast", async ({ page }) => {
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Success Toast" });
  // Focused explicitly rather than via trigger.click(): WebKit does not
  // focus a <button> on a mouse click (real Safari behavior), so a
  // keyboard user is simulated directly instead of relying on click-to-focus.
  await trigger.focus();
  await page.keyboard.press("Enter");

  const toast = page.locator(".toaster-toast");
  await expect(toast).toBeVisible();
  const dismissButton = toast.getByRole("button", { name: "Dismiss toast" });
  await dismissButton.focus();
  await expect(dismissButton).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(toast).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

test("keeps the dismiss button at the trailing edge in a right-to-left layout", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  await page.getByRole("button", { name: "Success Toast" }).click();

  const toast = page.locator(".toaster-toast");
  await expect(toast).toBeVisible();
  const dismissButton = toast.getByRole("button", { name: "Dismiss toast" });
  const toastBox = (await toast.boundingBox())!;
  const buttonBox = (await dismissButton.boundingBox())!;
  const distFromLeft = buttonBox.x - toastBox.x;
  const distFromRight = toastBox.x + toastBox.width - (buttonBox.x + buttonBox.width);

  // In RTL, the trailing edge is the left; the button should sit snug
  // against it, not the physical right (a physical `margin-left: auto`
  // would instead push it toward the physical right regardless of
  // direction).
  expect(distFromLeft).toBeLessThan(distFromRight);

  await page.evaluate(() => {
    document.documentElement.dir = "";
  });
});

test("scrolls an overflowing stack instead of running off-screen, keeping the newest toast in view", async ({
  page,
}) => {
  // Short enough that even the default maxVisible (5) of ordinary short
  // toasts cannot all fit -- maxVisible caps how many render at once
  // regardless of how many times the trigger is clicked, so the viewport
  // (not the click count) is what has to force the overflow here.
  await page.setViewportSize({ width: 400, height: 120 });
  await page.goto("/");
  await page.locator("#select-position").selectOption("top-right");
  await page.locator("#check-auto-dismiss").uncheck();

  // Dispatched one at a time, in order: each click must be its own
  // sequential toast dispatch for the "newest is first" assertion below
  // to mean anything, so this can't be parallelized.
  //
  // `dispatchEvent` rather than `click()`: at this viewport the top-right
  // stack lands over the trigger, so a real click's hit test finds a toast
  // and Playwright retries until the test times out. What is under test is
  // the stack, not the pointer reaching the button.
  const trigger = page.getByRole("button", { name: "Success Toast" });
  await trigger.dispatchEvent("click");
  await trigger.dispatchEvent("click");
  await trigger.dispatchEvent("click");
  await trigger.dispatchEvent("click");
  await trigger.dispatchEvent("click");

  const stack = page.locator("[data-toast-container]");
  await expect.poll(() => stack.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);

  const stackBox = (await stack.boundingBox())!;
  expect(stackBox.y).toBeGreaterThanOrEqual(0);
  expect(stackBox.y + stackBox.height).toBeLessThanOrEqual(121);

  // Newest is inserted first for a top-anchored stack (see
  // isTopAnchoredPosition in dom.ts) and should already be visible without
  // any further scrolling -- the whole point of scrolling-to-reveal on
  // dispatch.
  await expect(page.locator(".toaster-toast").first()).toBeInViewport();

  await page.locator("#check-auto-dismiss").check();
});

test("hides the stack's own scrollbar chrome while still allowing it to scroll", async ({ page }) => {
  // Short enough to force overflow, same as the scroll-to-reveal test above.
  await page.setViewportSize({ width: 400, height: 120 });
  await page.goto("/");
  await page.locator("#select-position").selectOption("top-right");
  await page.locator("#check-auto-dismiss").uncheck();

  // `dispatchEvent` for the reason the test above gives.
  const trigger = page.getByRole("button", { name: "Success Toast" });
  await trigger.dispatchEvent("click");
  await trigger.dispatchEvent("click");
  await trigger.dispatchEvent("click");
  await trigger.dispatchEvent("click");
  await trigger.dispatchEvent("click");

  const stack = page.locator("[data-toast-container]");
  await expect.poll(() => stack.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);

  // A platform scrollbar that reserves layout space (the classic, non-overlay
  // kind) shrinks clientWidth below offsetWidth by its own track width;
  // hiding the scrollbar's chrome leaves nothing to reserve, so the two stay
  // equal even though the stack is still genuinely scrollable (asserted
  // above via scrollHeight/clientHeight).
  const widths = await stack.evaluate((el) => ({ offsetWidth: el.offsetWidth, clientWidth: el.clientWidth }));
  expect(widths.clientWidth).toBe(widths.offsetWidth);

  await page.locator("#check-auto-dismiss").check();
});

test("keeps a narrower toast flush against the stack's anchored edge when a wider sibling joins it", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("#check-auto-dismiss").uncheck();

  // Every toast's animations are ended before a bounding box is read --
  // mid-animation, an in-flight transform makes the read meaningless
  // regardless of the fix this test is for.
  const toasts = page.locator(".toaster-toast");

  // Default position is Bottom Right, anchored via a physical `right`.
  const successToast = toasts.filter({ hasText: "Changes saved successfully!" });
  await page.getByRole("button", { name: "Success Toast" }).click();
  await expect(successToast).toBeVisible();
  await settle(toasts);
  const before = (await successToast.boundingBox())!;

  // Longer message widens the stack's own shrink-to-fit width; the already-
  // rendered, narrower toast must stay pinned to the physically anchored
  // right edge instead of drifting left along with the stack's growing
  // left edge (the bug: cross-axis default alignment left-aligns every
  // toast to the stack, leaving a gap on the anchored side). Info, not
  // Warning, so both toasts share the "status" role (warning is "alert")
  // and the count assertion below actually covers both.
  await page.getByRole("button", { name: "Info Toast" }).click();
  await expect(toasts).toHaveCount(2);
  await settle(toasts);
  const after = (await successToast.boundingBox())!;

  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.width).toBeCloseTo(before.width, 0);

  await page.locator("#check-auto-dismiss").check();
});

test("computes the stack-push animation's delta from the new toast's real height, not its empty shell", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("#check-auto-dismiss").uncheck();

  await page.getByRole("button", { name: "Success Toast" }).click();
  await expect(page.locator(".toaster-toast")).toHaveCount(1);

  // The new toast's own entrance keyframes and the sibling's push keyframes
  // are both created synchronously in the same render() call, so reading
  // them right after dispatch (no wait) is fine -- unlike a live bounding
  // box, a keyframe's own recorded values never change after creation.
  await page.getByRole("button", { name: "Info Toast" }).click();
  await expect(page.locator(".toaster-toast")).toHaveCount(2);

  const { deltaFromKeyframe, expectedDelta } = await page.evaluate(() => {
    const stack = document.querySelector("[data-toast-container]") as HTMLElement;
    const [firstToast, secondToast] = Array.from(document.querySelectorAll(".toaster-toast")) as HTMLElement[];
    const pushAnimation = firstToast
      .getAnimations()
      .find(
        (animation) => typeof (animation.effect as KeyframeEffect | null)?.getKeyframes()[0].translate === "string",
      );
    const startTranslate = (pushAnimation?.effect as KeyframeEffect | undefined)?.getKeyframes()[0].translate;
    const deltaFromKeyframe =
      typeof startTranslate === "string" ? Math.abs(Number.parseFloat(startTranslate.split(" ")[1] ?? "0")) : 0;
    const gap = Number.parseFloat(getComputedStyle(stack).columnGap || "0");
    const expectedDelta = secondToast.getBoundingClientRect().height + gap;
    return { deltaFromKeyframe, expectedDelta };
  });

  // The bug: measuring the sibling's "next" position right after inserting
  // the new toast's still-empty shell (before populateToastContent gives it
  // real height) understated this delta to the empty shell's much shorter
  // height, leaving the true, larger move to happen later as an unanimated
  // snap -- see captureStackRects's doc comment in dom.ts.
  expect(deltaFromKeyframe).toBeCloseTo(expectedDelta, 0);

  await page.locator("#check-auto-dismiss").check();
});

test("runs the loader's spin keyframes", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Show Persistent Loader" }).click();

  // Browsers create the CSSAnimation even when no @keyframes rule matches its
  // name, but its effect then has no keyframes, so check those too: this fails
  // if the name and the keyframes drift apart.
  const spinner = page.locator(".toaster-toast-spinner");
  await expect
    .poll(() =>
      spinner.evaluate((el) =>
        el
          .getAnimations()
          .some(
            (a) =>
              a instanceof CSSAnimation &&
              a.animationName === "toaster-toast-spin" &&
              (a.effect as KeyframeEffect | null)?.getKeyframes().length,
          ),
      ),
    )
    .toBe(true);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("disables indefinite loader animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.getByRole("button", { name: "Show Persistent Loader" }).click();

    const spinner = page.locator(".toaster-toast-spinner");
    await expect(spinner).toHaveCSS("animation-name", "none");
  });
});

test("takes an empty stack out of landmark navigation", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Dismiss Button").check();
  await page.locator("#check-auto-dismiss").uncheck();
  await page.getByRole("button", { name: "Success Toast" }).click();

  const region = page.getByRole("region", { name: "Notifications" });
  await expect(region).toHaveCount(1);
  await region.getByRole("button", { name: "Dismiss toast" }).click();
  await expect(page.locator(".toaster-toast")).toHaveCount(0);
  await expect(region).toHaveCount(0);
  await expect(page.locator("[data-toast-container]")).toHaveCount(1);
});
