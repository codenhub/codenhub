import { freezeFeedbackMap } from "../bucket";
import { MODULE_LOAD_FAILED } from "./browser-feedback";
import { DEVELOPER_FAULT_MESSAGE } from "./messages";

/**
 * Raw name mapping definitions for common browser and Web API errors.
 *
 * Provides fallback messages, stable consumer translation keys, and source labels for typical browser DOMExceptions.
 * Each `DOMException` name is flagged `domExceptionOnly`, so an application's or a library's own
 * error class with the same name, such as a `NotFoundError` for a missing record, does not take
 * these words by its name. `ChunkLoadError` matches any error with that name.
 */
export const browserErrorNames = freezeFeedbackMap({
  AbortError: {
    message: "The request was cancelled before it finished.",
    messageKey: "error.browser.abort",
    source: "browser",
    domExceptionOnly: true,
  },
  QuotaExceededError: {
    message:
      "This couldn't be saved because your browser's storage for this site is full. Clear some site data, then try again.",
    messageKey: "error.browser.storageQuotaExceeded",
    source: "browser.storage",
    domExceptionOnly: true,
  },
  NotAllowedError: {
    message:
      "This was blocked because it wasn't allowed, either by you or by your browser. Try again, and allow it if your browser asks.",
    messageKey: "error.browser.permissionDenied",
    source: "browser.permissions",
    domExceptionOnly: true,
  },
  NotFoundError: {
    message: "We couldn't find something this needs. Try again, and reload the page if it keeps happening.",
    messageKey: "error.browser.notFound",
    source: "browser",
    domExceptionOnly: true,
  },
  SecurityError: {
    message:
      "Your browser blocked this for security reasons. Try a different browser, and contact support if it keeps happening.",
    messageKey: "error.browser.security",
    source: "browser",
    domExceptionOnly: true,
  },
  TimeoutError: {
    message:
      "This took too long and was stopped. Check your internet connection, then check whether it went through before trying again.",
    messageKey: "error.browser.timeout",
    source: "browser",
    domExceptionOnly: true,
  },
  NotSupportedError: {
    message: "Your browser doesn't support this. Update it or use a different browser.",
    messageKey: "error.browser.notSupported",
    source: "browser",
    domExceptionOnly: true,
  },
  InvalidStateError: {
    message: DEVELOPER_FAULT_MESSAGE,
    messageKey: "error.browser.invalidState",
    source: "browser",
    domExceptionOnly: true,
  },
  NetworkError: {
    message: "A network problem interrupted this. Check your internet connection and try again.",
    messageKey: "error.browser.network",
    source: "browser.network",
    domExceptionOnly: true,
  },
  NotReadableError: {
    message:
      "We couldn't access the file or device this needs. Close any other app that is using it, or choose the file again, then retry.",
    messageKey: "error.browser.notReadable",
    source: "browser",
    domExceptionOnly: true,
  },
  EncodingError: {
    message:
      "We couldn't read this file because it's damaged or in a format that isn't supported. Choose a different file.",
    messageKey: "error.browser.encoding",
    source: "browser",
    domExceptionOnly: true,
  },
  // Not a DOMException: webpack names the error it throws when a code-split chunk fails to load,
  // which is most often a tab left open across a deploy.
  ChunkLoadError: MODULE_LOAD_FAILED,
});
