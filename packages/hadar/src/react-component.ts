// Checks the route options typed `unknown` so a component's return type can depend on the registered router.
import { isValidElement, type ComponentType } from "react";

import { invalidRoute } from "./errors";

const portalType = Symbol.for("react.portal");

/**
 * `value` as a component: a function, or an object React renders as one, such as `memo`'s, `forwardRef`'s, or
 * `lazy`'s result.
 *
 * @throws {RouterError} `router.invalid_route` for anything else, such as an element: `<NoteList />` rather than
 *   `NoteList`.
 */
export const componentOf = (value: unknown, what: string): ComponentType => {
  if (typeof value === "function") {
    return value as ComponentType;
  }
  if (isValidElement(value)) {
    throw invalidRoute(`${what} must be a component, such as NoteList, not an element, such as <NoteList />.`);
  }
  // A portal is a node like an element, but `isValidElement` does not recognize it.
  if (typeof value === "object" && value !== null && "$$typeof" in value && value.$$typeof === portalType) {
    throw invalidRoute(`${what} must be a component, not a portal.`);
  }
  if (typeof value === "object" && value !== null && "$$typeof" in value) {
    return value as ComponentType;
  }
  throw invalidRoute(`${what} must be a component, not ${value === null ? "null" : typeof value}.`);
};
