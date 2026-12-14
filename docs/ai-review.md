---
status: IMPLEMENTED
last_updated: 2026-12-14
scope: The AI reviewers a pull request can ask for, and which one to ask.
---

# AI review

This document lists the AI reviewers available to a pull request and how to choose among them. [Contributing](../CONTRIBUTING.md#ai-review) owns when an agent may ask for one.

No AI reviewer runs on its own: automatic reviews are off in the CodeRabbit, cubic, and Codex dashboards, and Claude runs only from a workflow that answers a mention. Each one draws on a limited allowance, so a review is asked for on the pull requests that need it rather than spent on every push:

| Reviewer   | Ask with                                 | Draws on                                               |
| ---------- | ---------------------------------------- | ------------------------------------------------------ |
| CodeRabbit | a `@coderabbitai review` comment         | its open source plan, a few reviews an hour per author |
| cubic      | a `@cubic-dev-ai review this PR` comment | its free plan                                          |
| Codex      | a `@codex review` comment                | the maintainer's ChatGPT subscription                  |
| Claude     | a `@claude review` comment               | the maintainer's Claude subscription                   |

Ask once the pull request is ready, not while it is a draft, and again only after a change worth a second look. A change to a published package, CI, or a security property earns a review; a typo or a dependency bump does not.

One reviewer is the default. Pick it by what the change risks, and by which allowance is cheapest to spend. A reviewer this list asks for on top of the default, such as Claude on the riskiest pull requests, is added to it and never replaces it:

- **CodeRabbit** by default, for any change. It comments broadly, small things included, and its hourly allowance comes back on its own, so it is the one to spend freely.
- **Codex** first for logic: a parser, a state machine, an edge case a test could miss. It reports only severe issues, so a quiet review is a meaningful one. It is also the fallback when CodeRabbit's hourly allowance is spent.
- **cubic** as the second opinion. Its allowance is the smallest and does not come back within the hour, so it is kept for the pull requests below.
- **Claude** last. Its allowance is the one that also writes the code, so a review spent there is work not done elsewhere. Ask it when CodeRabbit and Codex both have no allowance left, or as one more reviewer on the riskiest pull requests: the one that cuts a release, a change to the release and publishing workflows, or a security property. It reads no other comment on the pull request, so put any context it needs from the conversation in the `@claude review` comment.

Ask a second reviewer, of a different model, when a missed defect would reach users before anyone noticed: a change to a published package's contract, a security property, or the release and publishing workflows. Ask every reviewer only for the pull request that cuts a release. When two reviewers disagree, the finding with a concrete failing case wins, whichever one raised it.

## Reading the replies

An allowance cannot be checked in advance: whether a reviewer has one left shows only in its reply to a request. So "fall back when CodeRabbit's allowance is spent" means ask CodeRabbit, read what it answers, and ask the next reviewer only when that answer is the limit message below. Read each reply in full; CodeRabbit's messages look alike at a glance: four start with a bold heading in a colored box, and the fifth is one plain line.

- **"Review skipped"**, saying auto reviews are disabled. CodeRabbit posted it on every new pull request, before anyone asked for anything, until its review status messages were turned off in December 2026; older pull requests still carry it. It is not a review, not an answer to a request, and says nothing about its allowance. A review asked for afterwards still has to be asked for with `@coderabbitai review`.
- **"Review limit reached"**, saying the next review is available in some minutes. No review is coming: CodeRabbit never retries a request it turned down, whatever the time it names, so do not wait for it. Ask the next reviewer in the order above, or ask CodeRabbit again with a new comment once that time has passed.
- **"Rate Limit Exceeded"**, saying chat messages are limited per hour. Every comment that mentions CodeRabbit or replies in one of its threads is a chat message, `@coderabbitai review` included, and each person gets 25 an hour across all of the owner's repositories. Replying to each thread of a large review spends it: on #926, 30 thread replies were followed by a review request that CodeRabbit dropped (December 2026). As with the review limit, nothing is processed later. Ask for the review before replying in its threads, or ask again after the time it names.
- **"Review skipped: N files exceed the limit of 100."**, a plain reply with no heading. CodeRabbit does not review a pull request that changes more than 100 files, whatever its allowance, and asking again does not help: on #1030, 108 files got this reply (December 2026). Ask the next reviewer in the order above.
- **"Review finished"**, under "Action performed". The review is done. When it adds that CodeRabbit "does not re-review already reviewed commits", there was nothing new since its last review, and it found nothing more.

A review counts as done only once the reviewer has posted it on the pull request's head commit, as a review with its comments; `gh pr view <pr> --json reviews` lists them. CodeRabbit's `CodeRabbit` commit status passes whether it reviewed, skipped, or hit its limit, so it never shows that a review happened.
