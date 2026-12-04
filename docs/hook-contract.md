# Claude Code hook contract: what is confirmed

Checked 2026-11-23 against https://code.claude.com/docs/en/hooks, https://code.claude.com/docs/en/plugins/components.md and the tools reference.

## Documented

- Event `PermissionRequest`; input fields `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, `tool_name`, `tool_input`, optional `permission_suggestions`. No `tool_use_id`.
- Output: `hookSpecificOutput.decision` with `behavior` (`allow` or `deny`); `updatedInput` (allow only, replaces the whole input, and "AskUserQuestion and ExitPlanMode need this field"); `message` and `interrupt` (deny only).
- Exit code 0 applies printed JSON; exit code 2 is not a decision on this event. A hook that prints nothing leaves the normal prompt.
- Plugins: `hooks/hooks.json`, `${CLAUDE_PLUGIN_ROOT}` for the install directory, `timeout` in seconds.
- In `-p` runs a PermissionRequest hook can approve a call that would otherwise be denied.

## Not documented (so not assumed)

1. The shape of ExitPlanMode's `tool_input` as a hook sees it. Real session logs show the *tool call* input `{plan, planFilePath}`; the hook is assumed to get the same. The hook refuses (prints nothing) when `plan` is missing.
2. A complete deny example. The shape used here follows the field table.
3. Any channel for comments on an allow. Comments therefore reach the agent only on Request changes and Deny.
4. The default timeout for this event, and what happens on timeout. The shipped hook sets 86400 seconds and times itself out after an hour.
5. A maximum hook runtime, and whether a multi-minute human review is intended use.
6. How a hook-issued deny appears in the session log. `verify` treats any `is_error` result as a rejection and looks for the receipt marker in it.

## Confirmed live (Claude desktop app, Windows, 2026-11-28; probe logging key names only, then the real observe hooks)

- Approving a plan: `PreToolUse` (tool_input `{plan, planFilePath}`, `tool_use_id`), `PermissionRequest`, then `PostToolUse` with `tool_response {plan, isAgent, filePath}`, `tool_input {_targetMode}` (no plan), `tool_use_id`, `permission_mode` = the mode chosen (for example `auto`), `duration_ms`.
- **Rejecting a plan fires no hook event at all** (no `PostToolUse`, no `PostToolUseFailure`). The log has an `is_error` result with toolUseResult "User rejected tool use".
- A plain rejection on the desktop app can end the session with no agent turn after it, so no `Stop` fires either. Observe mode therefore also settles on `SessionStart`, `SessionEnd`, the next `PreToolUse`, and when `receipts` or `verify` run.
- The session log writes the same `tool_use` more than once. A reader must treat a repeated id as the same call.
- A review-page approve (`PermissionRequest` hook, allow with `updatedInput` equal to the original) was accepted by the app and logged as an approval (2026-11-24). A review-page deny / request changes has not been run live.
- Claude Code's own print-mode run (`claude -p`, project hooks installed) fired the session hooks and settled a fixture rejection (2026-12-03), even though that run failed to authenticate. Which of `SessionStart` / `SessionEnd` fired was not recorded.
- Observe mode live: an approval was recorded by the hooks (`source: observed`); a rejection was recorded only after `settle` (`source: observed-log`). The `SessionStart`/`SessionEnd` settle path is covered by tests, not yet seen firing in the app.

## Still to confirm on a live session (needs a working Claude Code login or a desktop session with the hook installed)

- Real `tool_input` field names and whether `planFilePath` is present.
- That the deny `message` text reaches the agent and appears in the tool result (the `[agent-receipt:<id>]` marker is how `verify` proves it).
- That an allow with `updatedInput` equal to the original input is accepted.
- Windows: `node "<path>" hook` quoting, and the browser opening from a hook process.
