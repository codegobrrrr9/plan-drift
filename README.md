<div align="center">

# 🧾 plan-drift

**Did your coding agent stay inside the plan you approved?**

When you approve a plan, `agent-receipt drift` compares the files the plan names with the files the agent then edited, from the agent's own session log, and lists the edits the plan never mentioned. A signed, hash-chained receipt of each decision backs it up. It runs in the background: no page, no extra click. Zero dependencies. Nothing leaves your machine.

[![test](https://github.com/codegobrrrr9/plan-drift/actions/workflows/test.yml/badge.svg)](https://github.com/codegobrrrr9/plan-drift/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![zero deps](https://img.shields.io/badge/dependencies-0-brightgreen)

</div>

> Formerly **agent-receipt**. The command is `agent-receipt` (also `plan-drift`), the skill is `/agent-receipt`, and data stays in `~/.agent-receipt`, so nothing already installed breaks.

## The problem

You approve a plan that names three files. The agent edits six. Nothing tells you, and a week later nothing records what you approved. Claude Code's plan approval is a button: it leaves no decision record and no check against what happened next.

## What you get

**1. A drift check** (needs no setup, only the session log):

```
$ agent-receipt drift
plan 1: approved, DRIFT
        plan names 3 file(s), agent edited 6; 3 not in the plan: src/db.js, src/config.js, package.json
plan 2: approved, IN PLAN
        plan names 4 file(s), agent edited 4
plan 3: rejected
```

(Illustrative output, made-up files.) The same line is shown by `verify` under each approved decision.

**2. A receipt for every plan decision**, written in the background by hooks: the verdict, a hash of the exact plan text, the session, signed with an Ed25519 key and chained to the previous receipt. An edited, deleted, inserted, reordered or re-keyed receipt is named by `agent-receipt verify`.

```
   1  r-af8887f2  approve   chain ok  log: DELIVERED
        the log shows the plan approved; then 6 file(s) edited, 4 command(s) run; plan names 3 file(s), agent edited 6; 3 not in the plan: src/db.js, src/config.js, package.json
   2  r-3c91d7a0  rejected  chain ok  log: DELIVERED / FOLLOWED
        the log shows the plan rejected; no file edits followed
chain ok: 2 receipt(s), head ok.
```

**3. Optional review page** (`setup --mode review`): a local page where you annotate the plan and Approve, Request changes or Deny, with your comments sent back to the agent. It is for people in a terminal who want a visual review surface; the desktop app already has its own plan review, so observe mode (the default) leaves that alone.

## How the drift check decides

It reads file names out of the plan text (`src/a.js`, `README.md`, a directory like `lib/`), then compares them with the files the agent edited after the approval. An edit is "named" if its path ends with a name in the plan, or sits under a directory the plan names. It reports:

- **not in the plan:** files edited that the plan does not name. This is the part to look at.
- **named but never touched:** files the plan names that the agent neither edited nor read. Often just context the plan mentioned, so it is noisy.
- `NO FILES NAMED`: a plan that says "the auth module" names no file, so nothing can be checked. That is reported, not passed.

## Install

Paste into Claude Code:

```
Install plan-drift from https://github.com/codegobrrrr9/plan-drift. Follow its AGENTS.md, and show me the dry run of `agent-receipt setup` before applying anything.
```

By hand:

```bash
npx --yes --allow-git=all github:codegobrrrr9/plan-drift drift      # works now, on your latest session log, nothing installed
npx --yes --allow-git=all github:codegobrrrr9/plan-drift setup      # dry run: shows the hooks and the file it would change; --apply writes it
```

As a plugin: `/plugin marketplace add codegobrrrr9/plan-drift`, then `/plugin install plan-drift@plan-drift`.

`setup` adds five hooks that only record (`PreToolUse` and `PostToolUse` on `ExitPlanMode`, `Stop`, `SessionStart`, `SessionEnd`). They never answer a permission request, so Claude Code's own approve and reject work as before. `--scope project` limits it to one project.

## How decisions are captured

| Decision | How it is recorded |
|---|---|
| Approve | `PreToolUse` notes the plan, `PostToolUse` signs a receipt (`source: observed`) |
| Reject | **No hook fires** (seen live). The receipt is written afterwards from the agent's own log (`source: observed-log`) the next time a session starts or ends, a new plan is proposed, or you run `receipts` or `verify` |

So a rejection's receipt is written late: its time is when it was written, and `observed.decidedAt` holds the log's time for the decision. Your comments are not captured in observe mode, because the app does not pass them to hooks.

## Is the receipt worth anything?

Pre-registered, then run ([`benchmarks/results.first.md`](benchmarks/results.first.md)):

- **Tamper detection: 200 of 200** edits caught across eight kinds (change a verdict, edit a comment, change the plan hash, delete a middle receipt, delete the newest, insert a forgery, swap two, replace the key).
- **Stolen key: 0 of 20.** Someone who has your private key can re-sign the whole chain and nothing here notices. The key lives on the same machine, so this is **tamper-evidence for you, not proof of who was at the keyboard** and not an audit trail an outsider should rely on.
- **Overhead (review-page hook):** 104 ms median from start to the review URL; writing a receipt 54.7 ms median (the 50 ms target was missed and not tuned).

## Honest limits

- **The drift check is a guess from file names.** It cannot see what an edit did, and it has only been looked at on a handful of real plans on one machine: its accuracy is not measured. No benchmark here claims it is right.
- **Rejections are recorded late,** and comments are not captured in observe mode.
- **Confirmed live** on the Claude desktop app (Windows): approve is recorded by the hooks, a rejection fires no event and is reconstructed from the log. **Not seen live:** the desktop app firing `SessionStart`/`SessionEnd` (Claude Code's own run did), the review page's deny and request-changes paths, macOS and Linux. [`docs/hook-contract.md`](docs/hook-contract.md) lists each.
- `DELIVERED` means the log shows the verdict arrived, not that the agent understood it.
- Plan review only, Claude Code only. No code review, no sharing, no multi-session inbox.
- Receipts store the plan text after secret redaction (a heuristic detector); the hash is of the original text.

## Compared with the neighbours

From their READMEs on 2026-11-23; I have not run them.

| Tool | What it does | Where it is stronger |
|---|---|---|
| [plannotator](https://github.com/backnotprop/plannotator) | Local review surface for plans, diffs, HTML and an inbox; many agents | Everything except receipts and drift: code review, many hosts, sharing, a real product |
| [Tracekit](https://github.com/Cygnux-Labs/Tracekit) | Checks and signs each tool call; risky calls wait for approval; offline verifiers | Covers every tool call, witnesses, verifiers in three languages |
| [asqav](https://github.com/jagmarques/asqav-sdk) | Signed, hash-chained receipts for agent actions (post-quantum signatures) | Compliance-grade evidence and independent timestamping |

What this one is: a small check of "did the agent stay inside the plan I approved", with a signed record of the approval. I have not shown that it matters to anyone besides its author.

## Credits

The review-page idea comes from [plannotator](https://github.com/backnotprop/plannotator) (MIT OR Apache-2.0); no code copied. The log reader and secret detector come from the same author's [session_wrapper](https://github.com/codegobrrrr9/session_wrapper) and [agent-residue](https://github.com/codegobrrrr9/agent-residue). Same family as [seatbelt](https://github.com/codegobrrrr9/seatbelt), [alibi](https://github.com/codegobrrrr9/alibi), [tollgate](https://github.com/codegobrrrr9/tollgate) and [handbrake](https://github.com/codegobrrrr9/metads-handbrake).

## License

MIT.
