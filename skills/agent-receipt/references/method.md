# How agent-receipt works

## The hook

Claude Code runs `agent-receipt hook` on the `PermissionRequest` event for `ExitPlanMode` (the moment the agent asks to leave plan mode). The hook starts a server on `127.0.0.1` (random port, one-time token), opens the review page, and waits. Your verdict becomes a receipt on disk first; only then does the hook print its answer:

| Verdict | What the hook prints | What the agent sees |
|---|---|---|
| Approve | `behavior: allow` with the original `tool_input` as `updatedInput` (the docs say ExitPlanMode needs it) | the plan is approved. Your comments are in the receipt only |
| Request changes | `behavior: deny` with a message: a marker `[agent-receipt:<id>]`, your quoted selections and comments, "revise the plan and call ExitPlanMode again" | the message |
| Deny | `behavior: deny` with the same message form | the message |

If the page cannot open, the server dies, the input is not an ExitPlanMode request, or the timeout (default one hour, `AGENT_RECEIPT_TIMEOUT_SECONDS`) passes, the hook prints nothing and exits 0. Claude Code then asks the way it always does. It never allows by default.

## The receipt

One JSON file per decision in `~/.agent-receipt/receipts/` (`AGENT_RECEIPT_HOME` overrides). Fields: `id`, `seq`, `time`, `session` (id, project, hashes of the cwd and transcript path), `host`, `subject` (kind `plan`, SHA-256 of the exact plan text, a whitespace-normalised hash, length, title, the plan text after secret redaction), `verdict`, `annotations`, `general`, `reviewer` (your OS user name), `prev`, `keyId`, `hash`, `sig`.

- `hash` is the SHA-256 of the canonical JSON of the receipt without `hash` and `sig`. `sig` is an Ed25519 signature of that hash with the private key in `key.json` (mode 0600).
- `prev` is the previous receipt's hash, so editing, deleting, inserting or reordering a receipt breaks every later one.
- `head.json` is a signed pointer to the newest receipt, so deleting the newest receipts is caught too.
- `export` writes a proof: the receipt plus the public key. `verify --proof file` checks it without any private key.

**What this proves:** the record was not changed after the fact, and it was signed by whoever holds the key.
**What it does not prove:** that you were at the keyboard (anything that can run as you can sign), that the agent understood the feedback, or anything about a receipt that was never written. If someone deletes `head.json` and the newest receipts together and has your key, nothing here can tell.

## verify

1. **Chain:** every receipt's hash and signature, sequence 1..n with no gaps, `prev` links, the key id, the head pointer. Each problem is named.
2. **Log cross-check:** the Claude Code session log is found by session id. The `ExitPlanMode` call whose plan hash equals the receipt's is located (exact hash, or the whitespace-normalised one), its result is read, and then:

| Status | Meaning |
|---|---|
| `DELIVERED` | the plan is in the log and the result matches the verdict (for a rejection, the result carries this receipt's marker) |
| `DELIVERED (no marker)` | a rejection is in the log but your message is not visible in the result text |
| `MISMATCH` | the log shows the opposite verdict |
| `PLAN DIFFERS` | the log has a plan call at about that time, but not this plan text |
| `NOT SEEN IN LOG` | no log for the session, no plan call, or no result |

For a rejection it adds `FOLLOWED` (no file edits before the next plan; revising the plan file does not count) or `DEVIATED` (source files edited before any new plan).

## Verified, and not

Confirmed from the official hooks docs (2026-11-23): the `PermissionRequest` input fields, the allow and deny output shape, that `ExitPlanMode` needs `updatedInput` on an allow, `hooks/hooks.json` and `${CLAUDE_PLUGIN_ROOT}` for plugins.
Confirmed from real session logs (result prefixes and key names only): `ExitPlanMode` input `{plan, planFilePath}`, an approval result "User has approved your plan...", a rejection result "The user doesn't want to proceed with this tool use..." with `is_error`.

**Not confirmed live** (the `claude` CLI login on the build machine had expired, so no real hook run was possible): the exact `tool_input` the hook receives, what a hook-issued deny looks like in the log, how a multi-minute blocking hook behaves, Windows hook quoting. See `docs/hook-contract.md`.
