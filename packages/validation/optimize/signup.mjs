import { email, number, object, optional, string } from "@codenhub/validation";

export const signup = object({ name: string(), age: optional(number()), email: email() });
