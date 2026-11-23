<div align="center">

# 🧾 agent-receipt

**Review your coding agent's plan in a local page, and keep a signed receipt of every decision.**

When the agent proposes a plan, a page opens where you annotate it and approve, request changes or deny. The decision is written as a signed, hash-chained receipt, and `agent-receipt verify` then reads the agent's own session log to say whether your verdict was delivered and what the agent did next. Zero dependencies. Nothing leaves your machine.

[![test](https://github.com/codegobrrrr9/agent-receipt/actions/workflows/test.yml/badge.svg)](https://github.com/codegobrrrr9/agent-receipt/actions/workflows/test.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![zero deps](https://img.shields.io/badge/dependencies-0-brightgreen)

</div>

## The gap

[Plannotator](https://github.com/backnotprop/plannotator) (14K stars) proved the pattern: hook the agent's plan mode, open a local page, send your markup back as the agent's next turn. This repo is built on the same principle and adds what its own open issues ask for ([#899](https://github.com/backnotprop/plannotator/issues/899), [#3296](https://github.com/backnotprop/plannotator/issues/3296), [#3292](https://github.com/backnotprop/plannotator/issues/3292)): a durable record of **what you approved, which session got it, and whether the agent acted on it.**

It is a new, much smaller build, not a fork: v0.1 does plan review only, for Claude Code only. Nothing is copied from plannotator; the design comes from its public README. It does not do code review, an inbox, HTML artifacts or sharing, and it is not a replacement for any of those.

## What you get

1. **A review page** (`127.0.0.1`, one-time token): the plan rendered as Markdown, select text to comment, a general comment, and **Approve / Request changes / Deny**.
2. **The answer goes back to the agent.** Request changes and Deny arrive as a message with your quoted selections and comments. Approve lets the plan through. (Comments on an Approve are saved in the receipt but cannot reach the agent: the hook contract has no channel for them.)
3. **A receipt**, written before the agent is answered: the verdict, a hash of the exact plan text, your comments (secrets redacted), the session, signed with an Ed25519 key and chained to the previous receipt.
4. **`agent-receipt verify`:** the chain (an edited, deleted, inserted, reordered or re-keyed receipt is named), then the agent's session log, receipt by receipt (illustrative output, made-up ids):

```
   1  r-af8887f2  request_changes  chain ok  log: DELIVERED / FOLLOWED
        your message is in the log; no file edits followed
   2  r-3c91d7a0  approve          chain ok  log: DELIVERED
        the log shows the plan approved; then 4 file(s) edited, 6 command(s) run
chain ok: 2 receipt(s), head ok.
```

Statuses: `DELIVERED`, `DELIVERED (no marker)`, `MISMATCH`, `PLAN DIFFERS`, `NOT SEEN IN LOG`; and for a rejection `FOLLOWED` or `DEVIATED` (source files edited before any new plan). Definitions: [`references/method.md`](skills/agent-receipt/references/method.md).

## Install

Paste into Claude Code:

```
Install agent-receipt from https://github.com/codegobrrrr9/agent-receipt. Follow its AGENTS.md, and show me the dry run of `agent-receipt setup` before applying anything.
```

By hand:

```bash
npx --yes --allow-git=all github:codegobrrrr9/agent-receipt demo     # the review page on a made-up plan, nothing recorded
npx --yes --allow-git=all github:codegobrrrr9/agent-receipt setup    # shows the hook and the file it would change; --apply writes it
```

As a plugin: `/plugin marketplace add codegobrrrr9/agent-receipt`, then `/plugin install agent-receipt@agent-receipt`. Setup refuses if another tool (plannotator, for example) already hooks ExitPlanMode, because both would run.

## Is the receipt worth anything?

Pre-registered, then run ([`benchmarks/results.first.md`](benchmarks/results.first.md)):

- **Tamper detection: 200 of 200** edits caught across eight kinds (change a verdict, edit a comment, change the plan hash, delete a middle receipt, delete the newest, insert a forgery, swap two, replace the key).
- **Stolen key: 0 of 20.** Someone who has your private key can re-sign the whole chain and nothing here notices. The key lives on the same machine, so this is **tamper-evidence for you, not proof of who was at the keyboard.** An exported proof (`export`, `verify --proof`) lets a third party check a receipt with only the public key, but it proves the key signed it, not who held the key.
- **Overhead:** hook start to review URL 104 ms median; writing a receipt 54.7 ms median (the 50 ms target was missed and not tuned).
- **Local server:** a test matrix confirms it refuses no token, wrong token, foreign Host (DNS rebinding), foreign or missing Origin, wrong content type, oversize bodies and a second decision, and that a `</script>` inside a plan cannot run. (That is plannotator's open issue [#956](https://github.com/backnotprop/plannotator/issues/956), which concerns their server; this does not test theirs.)

## Honest limits

- **Not yet confirmed live inside Claude Code.** The hook was built from the official hooks docs and the real shapes in session logs. The `claude` CLI login on the build machine had expired, so no real hook run has happened. Unconfirmed: the exact `tool_input` the hook receives, what a hook-issued deny looks like in the log, how a multi-minute blocking hook behaves, Windows quoting. [`docs/hook-contract.md`](docs/hook-contract.md) lists each one. Until that is done, treat v0.1 as untested against the real agent.
- **The log cross-check is unmeasured against real sessions.** There are no hook-issued receipts yet to compare. The classifier reads the real approval and rejection wording from logs, but its accuracy is not measured.
- **`DELIVERED` means the log shows the verdict arrived.** It does not mean the agent understood or obeyed it. `FOLLOWED` and `DEVIATED` only look at file edits.
- Plan review only, Claude Code only, no code review, no sharing, no multi-session inbox.
- Receipts store the plan text after secret redaction (a heuristic detector, first-benchmark recall 91.3% on its author's corpus); the hash is of the original text.
- A timeout, a crash, no browser or a bad input leaves Claude Code to ask as usual. That is deliberate: the hook never allows by default.

## Compared with the neighbours

From their READMEs on 2026-11-23; I have not run them.

| Tool | What it does | Where it is stronger |
|---|---|---|
| [plannotator](https://github.com/backnotprop/plannotator) | Local review surface for plans, diffs, HTML and an inbox; many agents | Everything except receipts: code review, many hosts, sharing, a real product |
| [Tracekit](https://github.com/Cygnux-Labs/Tracekit) | Checks and signs each tool call; risky calls wait for approval; offline verifiers | Covers every tool call, witnesses, verifiers in three languages |
| [asqav](https://github.com/jagmarques/asqav-sdk) | Signed, hash-chained receipts for agent actions (post-quantum signatures) | Compliance-grade evidence and independent timestamping |

What this one is: the annotated plan page and the receipt in one small tool, with the receipt checked against the agent's own log. I have not shown that the combination matters to anyone.

## Credits

Principle from [plannotator](https://github.com/backnotprop/plannotator) (MIT OR Apache-2.0); no code copied. The log reader and secret detector come from the same author's [session_wrapper](https://github.com/codegobrrrr9/session_wrapper) and [agent-residue](https://github.com/codegobrrrr9/agent-residue). Same family as [seatbelt](https://github.com/codegobrrrr9/seatbelt), [alibi](https://github.com/codegobrrrr9/alibi), [tollgate](https://github.com/codegobrrrr9/tollgate) and [handbrake](https://github.com/codegobrrrr9/metads-handbrake).

## License

MIT.
