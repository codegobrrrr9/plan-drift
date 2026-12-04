# How agent-receipt works

## Observe mode (the default)

`setup` adds five hooks that run `agent-receipt observe`. They only record and print nothing, so Claude Code's own approve and reject are untouched. Confirmed live on the Claude desktop app (Windows, 2026-11-28):

| Event | What it carries | What observe does |
|---|---|---|
| `PreToolUse` (`ExitPlanMode`) | `tool_use_id`, `tool_input {plan, planFilePath}` | writes a pending note (redacted plan text, hashes, session, transcript path) |
| `PostToolUse` (`ExitPlanMode`) | `tool_use_id`, `tool_response {plan, ...}`, `permission_mode` | the app approved it: signs a receipt (`source: observed`), clears the note |
| `Stop`, `SessionStart`, `SessionEnd` | session fields | settles anything still pending from the agent's own log |

**A rejection fires no hook event** (no `PostToolUse`, no `PostToolUseFailure`), and a plain rejection can end the session with no agent turn after it. So rejections are settled afterwards: when `Stop`, `SessionStart` or `SessionEnd` fires, when the next plan is proposed, or when you run `receipts`, `verify` or `settle`. The log has an `is_error` result for that plan call; the receipt is written then (`source: observed-log`, `observed.decidedAt` is the log's time for the decision). If the log shows no result yet, the note stays pending (dropped after a week).

Your comments are not captured: the app does not pass them to hooks.

## The drift check

`drift.js`. From the plan text it extracts file-like names (anything with a known extension, a name in backticks, a directory ending in `/`, a few dotfiles; URLs, versions, bare extensions such as `.html`, library names such as `Three.js` and code such as `window.print` are skipped). From the log it takes the files the agent edited after the approval (Edit, MultiEdit, Write, NotebookEdit; edits to the plan file itself are ignored) and the files it read.

- An edit is **named** if its path equals a plan name, ends with `/` + a plan name, matches a bare file name, or sits under a directory the plan names.
- **DRIFT**: at least one edit is not named. **IN PLAN**: every edit is named. **NO FILES NAMED**: the plan names no file, so nothing can be checked.
- "named but never touched": plan names that were neither edited nor read.

It is a heuristic on names. It cannot see what an edit did, a plan can name a file only as context, and a plan can omit a file it will obviously touch. The accuracy is not measured. Edits made through a shell command are not seen (only the edit tools are); commands are counted, not read.

The session log writes the same tool call more than once; the reader treats a repeated tool id as the same call.

## The receipt

One JSON file per decision in `~/.agent-receipt/receipts/` (`AGENT_RECEIPT_HOME` overrides). Fields: `id`, `seq`, `time`, `session` (id, project, tool use id, hashes of the cwd and transcript path), `host`, `subject` (kind `plan`, SHA-256 of the exact plan text, a whitespace-normalised hash, length, title, the plan text after secret redaction), `verdict` (`approve`, `rejected`, or in review mode `request_changes` / `deny`), `source` (optional since 0.2.0: `review-page`, `observed`, `observed-log`), `observed`, `annotations`, `general`, `reviewer` (your OS user name), `prev`, `keyId`, `hash`, `sig`. A receipt written before 0.2.0 has no `source` and verifies the same way.

- `hash` is the SHA-256 of the canonical JSON of the receipt without `hash` and `sig`. `sig` is an Ed25519 signature of that hash with the private key in `key.json` (mode 0600).
- `prev` is the previous receipt's hash, so editing, deleting, inserting or reordering a receipt breaks every later one.
- `head.json` is a signed pointer to the newest receipt, so deleting the newest receipts is caught too.
- `export` writes a proof: the receipt plus the public key. `verify --proof file` checks it without any private key.

**What this proves:** the record was not changed after the fact, and it was signed by whoever holds the key.
**What it does not prove:** that you were at the keyboard (anything that can run as you can sign), that the agent understood anything, or anything about a decision that was never recorded. An `observed-log` receipt records what the log showed at the time it was written, not that a hook witnessed the decision. If someone has your key and deletes `head.json` and the newest receipts together, nothing here can tell.

## verify

1. **Chain:** every receipt's hash and signature, sequence 1..n with no gaps, `prev` links, the key id, the head pointer. Each problem is named.
2. **Log cross-check:** the session log is found by session id. The `ExitPlanMode` call whose plan hash equals the receipt's is located (exact hash, or the whitespace-normalised one), its result is read, and then:

| Status | Meaning |
|---|---|
| `DELIVERED` | the plan is in the log and the result matches the verdict (for a review-page rejection, the result carries this receipt's marker) |
| `DELIVERED (no marker)` | a review-page rejection is in the log but your message is not visible in the result text |
| `MISMATCH` | the log shows the opposite verdict |
| `PLAN DIFFERS` | the log has a plan call at about that time, but not this plan text |
| `NOT SEEN IN LOG` | no log for the session, no plan call, or no result |

For an approval it adds the drift summary. For a rejection it adds `FOLLOWED` (no file edits before the next plan; revising the plan file does not count) or `DEVIATED` (source files edited before any new plan).

## Review mode (optional)

`setup --mode review` installs a `PermissionRequest` hook on `ExitPlanMode` instead. It starts a server on `127.0.0.1` (random port, one-time token), opens a review page, and answers the permission request with your verdict: approve (an allow with the original `tool_input` as `updatedInput`), or a deny whose message carries a marker `[agent-receipt:<id>]`, your quoted selections and comments. The receipt is written before the answer. If the page cannot open, the server dies, or the timeout (default one hour, `AGENT_RECEIPT_TIMEOUT_SECONDS`) passes, the hook prints nothing and exits 0, so Claude Code asks as usual; it never allows by default. It refuses setup if another tool already hooks `ExitPlanMode`. Live-confirmed for approve only.

## Verified, and not

Live on the Claude desktop app (Windows): the observe hooks and the event sequence above, a recorded approval, a reconstructed rejection, and a review-page approve. Claude Code's own print-mode run fired the session hooks and settled a fixture rejection. Not seen live: the desktop app firing `SessionStart` / `SessionEnd`, the review page's deny and request-changes, macOS and Linux. See `docs/hook-contract.md`.
