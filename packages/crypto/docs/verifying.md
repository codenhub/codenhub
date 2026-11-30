---
title: Verifying passwords
description: Checking a password at sign-in, what each answer means, and replacing a weak hash when needsRehash says so.
---

# Verifying passwords

This page covers the sign-in half of the running example: checking what a user typed against the string you stored at sign-up, and using the same sign-in to upgrade a hash that has fallen behind your current settings.

## Checking a password

```ts
const user = await db.users.findByEmail(email);
const check = await passwords.verify(password, user.passwordHash);

if (!check.ok) {
  log.error("unreadable password hash", { issues: check.error.issues });
  return { error: "Sign-in failed." };
}
if (!check.value.isMatch) {
  return { error: "Wrong email or password." };
}
// signed in
```

`verify` reads the cost and salt from the stored string, derives a key from the password with them, and compares it to the stored key in constant time, so how long a comparison takes does not reveal how much of the key matched. It does not use the hasher's own cost options to check: a hash made with any cost within the [limits](limits.md) checks, whichever hasher made it, on whichever runtime.

There are three answers:

| Result                                                        | Meaning                                                                    |
| ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `{ ok: true, value: { isMatch: true, needsRehash } }`         | The password is right. `needsRehash` is covered below.                     |
| `{ ok: true, value: { isMatch: false, needsRehash: false } }` | The password is wrong.                                                     |
| `{ ok: false, error: { issues } }`                            | The stored string is not a hash this hasher checks. No password was tried. |

A wrong password is an ordinary answer, not a failure, because it is the expected outcome of a typo. A failure is about the stored string: it is malformed, it comes from another algorithm such as bcrypt, or its cost is above your limits. That usually means a bug, a migration that left old rows behind, or a row someone tampered with, which is why the example logs it. The issues never hold the password, the salt or the key, so logging them is safe. [Issues](errors.md) lists each code.

A password longer than the [password limit](limits.md#the-password-limit) is answered with `isMatch: false`, without deriving anything, since no hash this hasher makes can match it. The stored string is read first, so an unreadable hash is reported even when the password is also too long.

Like `hash`, `verify` throws a `TypeError` when the password is not a string. The stored hash can be anything: a `null` from an empty column gives a `malformed_hash` failure, not an exception.

## Upgrading a weak hash

`needsRehash` is `true` when the password matched and the stored hash is weaker than what this hasher makes now. That is when you have the password in hand, so it is the one moment you can replace the hash:

```ts
if (check.value.needsRehash) {
  const upgraded = await passwords.hash(password);
  if (upgraded.ok) {
    // Only if the row still holds the hash just checked: a password reset in between must win.
    await db.users.updateWhere({ id: user.id, passwordHash: user.passwordHash }, { passwordHash: upgraded.value });
  }
}
```

Make the update conditional on the hash you verified, as above, or in SQL `UPDATE users SET password_hash = $new WHERE id = $id AND password_hash = $checked`. If the user resets their password while this sign-in is hashing, an unconditional update would write a hash of the old password over the new one, and the old password would work again.

The stored hash is compared setting by setting. It needs a rehash when any one of these is below the hasher's current value:

- its memory, below the hasher's `memory`;
- its passes, below the hasher's `passes`;
- its salt, shorter than 16 bytes;
- its key, shorter than 32 bytes.

A hash is kept when every one of them is at least the current value. A hash with more memory and fewer passes than the hasher's, such as 46 MiB and one pass against the default 19 MiB and two, is rehashed even though OWASP rates both equally strong: comparing each setting on its own keeps the rule simple to predict, and the rehash costs one extra hash at one sign-in. Lanes are not compared, since a different lane count makes a hash neither stronger nor weaker.

`needsRehash` is always `false` when the password does not match, so a wrong password never triggers a write.

The rehash is a normal `hash` call, so it can fail only with `password_too_long`, which cannot happen for a password that just matched under the same limit. If the update to your database fails, nothing is lost: the old hash still checks, and the next sign-in tries again.

Next, [Limits](limits.md) covers the bounds `verify` applies to a stored hash before it does any work.
