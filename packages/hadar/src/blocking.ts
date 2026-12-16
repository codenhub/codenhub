import { report } from "./inspect";
import type { BlockedNavigation, Blocker } from "./types";

/** What the blockers need from the router. */
interface BlockingHost {
  /** The navigation held now. */
  readonly blocked: () => BlockedNavigation | null;
  /** Sets the held navigation and tells the listeners. */
  readonly setBlocked: (blocked: BlockedNavigation | null) => void;
}

/** What the router knows of a navigation the blockers are asked about. */
interface CheckedNavigation {
  /** The destination, as the blockers receive it. */
  readonly url: URL;
  /** Whether the router handles the navigation in the document. */
  readonly isIntercepted: boolean;
  /** Whether it goes to the page on screen, same path and query, which stays mounted, so nothing is lost. */
  readonly isOnScreen: boolean;
  /** Sends the navigation again with an `info` that passes the blockers. */
  readonly replay: (info: object) => Promise<boolean>;
}

/** The blockers of a router, and the rules for which navigations they hold. */
export interface Blocking {
  /** Registers a blocker; see `Router.block`. */
  block(blocker: Blocker): () => void;
  /**
   * An `info` that lets the one navigation carrying it past every blocker, such as a redirect or a held
   * navigation the user let through. Call `release` once that navigation settled.
   */
  pass(): object;
  /** Ends a pass that its navigation did not use, so a later navigation does not take it. */
  release(info: object, isLeft: boolean): void;
  /**
   * Decides on a `navigate` event, holding it when a blocker asks to.
   *
   * @returns Whether the navigation was held.
   */
  check(event: NavigateEvent, target: CheckedNavigation): boolean;
  /** Listens for `beforeunload` while the router runs and a blocker is registered. */
  sync(isRunning: boolean): void;
}

/** Creates the blockers of a router. */
export function createBlocking(host: BlockingHost): Blocking {
  const blockers = new Set<Blocker>();
  let isRunning = false;
  // Set to the `info` of a navigation past every blocker: only that navigation skips them.
  let bypass: object | null = null;
  // Set when a navigation past the blockers leaves the document, so its `beforeunload` does not ask again.
  // Browsers differ on whether `beforeunload` fires before or after `navigate`, so both checks read the flags.
  let isUnloadAllowed = false;
  // Set when `beforeunload` asked the user to confirm leaving, which a `navigate` event right after it means
  // they did. WebKit sends that event before a timer the prompt's task set runs, so the timer clears the flag
  // when the user stayed, and so does their next pointer or key press. See the package's AGENTS.md.
  let isLeaveConfirmed = false;

  const forgetConfirmation = (): void => {
    isLeaveConfirmed = false;
  };

  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (bypass !== null || isUnloadAllowed) {
      return;
    }
    if ([...blockers].some((blocker) => blocker(null))) {
      event.preventDefault();
      isLeaveConfirmed = true;
      setTimeout(forgetConfirmation, 0);
    }
  };

  const sync = (): void => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const listen = isRunning && blockers.size > 0 ? globalThis.addEventListener : globalThis.removeEventListener;
    listen?.call(globalThis, "beforeunload", onBeforeUnload as EventListener);
    listen?.call(globalThis, "pointerdown", forgetConfirmation, true);
    listen?.call(globalThis, "keydown", forgetConfirmation, true);
  };

  const pass = (): object => {
    const info = {};
    bypass = info;
    return info;
  };

  const release = (info: object, isLeft: boolean): void => {
    // A pass that failed before its `navigate` event must not let a later navigation past the blockers.
    if (bypass === info) {
      bypass = null;
    }
    // A navigation leaving the page that something else cancelled did not leave it.
    if (!isLeft) {
      isUnloadAllowed = false;
    }
  };

  // `url` is the object the blockers received, so a blocker can tell the navigation it held by identity.
  const hold = (url: URL, replay: (info: object) => Promise<boolean>): void => {
    const blocked: BlockedNavigation = {
      url,
      proceed() {
        if (host.blocked() !== blocked) {
          return;
        }
        host.setBlocked(null);
        const info = pass();
        void (async () => {
          let isDone = false;
          try {
            isDone = await replay(info);
          } catch (error) {
            // Nothing awaits `proceed()`, so report the failure as an uncaught error would be.
            report(error);
          } finally {
            release(info, isDone);
          }
        })();
      },
      cancel() {
        if (host.blocked() === blocked) {
          host.setBlocked(null);
        }
      },
    };
    host.setBlocked(blocked);
  };

  return {
    block(blocker) {
      // A wrapper, so the same function registered twice is removed once per call.
      const entry: Blocker = (destination) => {
        try {
          return blocker(destination);
        } catch (error) {
          // A blocker that fails cannot say the user's work is safe to lose, so it holds.
          report(error);
          return true;
        }
      };
      blockers.add(entry);
      sync();
      return () => {
        blockers.delete(entry);
        sync();
        const held = host.blocked();
        // The held navigation stays only while a remaining blocker would still hold it.
        if (held !== null && ![...blockers].map((blocker) => blocker(held.url)).includes(true)) {
          host.setBlocked(null);
        }
      };
    },

    pass,
    release,

    check(event, { url, isIntercepted, isOnScreen, replay }) {
      // WebKit fires `beforeunload` before `navigate` for a navigation that leaves the document, so the user has
      // answered the browser's prompt for this one already. See the package's AGENTS.md.
      const isConfirmed = isLeaveConfirmed && !isIntercepted;
      isLeaveConfirmed = false;
      isUnloadAllowed = false;
      if (bypass !== null && event.info === bypass) {
        bypass = null;
        isUnloadAllowed = !isIntercepted;
        return false;
      }
      if (
        isConfirmed ||
        // Such as `router.reload()` or a save posting to the page's own action.
        (isOnScreen && isIntercepted) ||
        // Only the router's own actions can receive the original body again on replay.
        (event.formData !== null && !isIntercepted) ||
        !event.cancelable ||
        // Every blocker is asked, so each one learns whether it is among those holding the navigation.
        ![...blockers].map((blocker) => blocker(url)).includes(true)
      ) {
        return false;
      }
      event.preventDefault();
      hold(url, replay);
      return true;
    },

    sync(running) {
      isRunning = running;
      sync();
    },
  };
}
