/**
 * The History API fallback: a navigation over `history.pushState` for browsers without the Navigation API, and hash
 * mode for `file://` and hosts that serve one file.
 *
 * @packageDocumentation
 */

export { createHistoryNavigation, type HistoryNavigationOptions } from "./history-navigation";
