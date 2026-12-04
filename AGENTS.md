# agent-receipt: engineering rules (for any coding agent working on this repo, and for agents using the tool)

This file is the one source of truth. `CLAUDE.md` is one line: `@AGENTS.md`.

## Using the tool

1. When the user asks what they approved, whether an agent followed a decision, or for proof of a decision, run `agent-receipt verify` and quote it. Do not answer from memory.
2. Never edit, delete or re-create a receipt, `head.json` or `key.json`. A broken chain is a finding to report, not something to repair.
3. Never run `agent-receipt setup --apply` without the user's yes in that conversation. It edits their Claude Code settings. Show the dry run first.
4. Never approve, reject or comment on a plan on the user's behalf, and never open the optional review page to answer it yourself.
5. Say what a receipt is: tamper-evident and checkable with the public key. It does not prove who was at the keyboard, and `DELIVERED` means the log shows the verdict arrived, not that the agent understood it.
5b. Say what the drift check is: file names in the plan against files the agent edited. It cannot see what an edit did, its accuracy is not measured, and a plan that names no files cannot be checked.

## Working on the code

6. Zero dependencies, Node >= 18, plain ES modules. No PHP, no bundler, no framework in the page.
7. Hosts go through an adapter (`scripts/adapters/<host>.js`) with `describe()`, `parseHookInput()` and `formatDecision()`. Nothing outside an adapter knows a host's JSON shape. Every adapter gets an offline emulator test that feeds the hook a recorded input.
8. **Fail safe:** the hook never allows by default. Any error, timeout or unreadable input prints nothing and exits 0, so Claude Code asks the user itself. A test covers each.
9. **Never print or store a secret.** Plan text and comments go through the detector before they are stored. Test fixtures build fake keys at run time; no tracked file may contain a key-shaped string (`tests/repo.test.js` fails the build).
10. The review server binds 127.0.0.1, needs the one-time token, checks Host and Origin, takes one decision, and caps the body. Do not add an endpoint without the same checks and a refusal test.
11. A change to the receipt format needs a version bump and a test that an old receipt still verifies or is reported as an old version.
12. Public repo hygiene: assume every tracked file is public. Placeholders only, review the staged diff before committing, stop and tell the user if a real value appears.
13. After opening a PR, poll CI and review comments until every actionable item is resolved. Passing checks is not the same as review done.
