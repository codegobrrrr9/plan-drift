---
name: agent-receipt
description: Plan review for Claude Code with signed decision receipts. When the agent proposes a plan, a local page opens where the user annotates it and approves, requests changes or denies; the decision is written as a signed, hash-chained receipt before the agent is answered. `agent-receipt verify` checks the chain and then reads the agent's own session log to say whether the verdict was delivered and what the agent did next. Use when the user asks what they approved, whether the agent followed a decision, for proof or an audit trail of plan approvals, wants to review plans in a browser, or says /agent-receipt.
license: MIT
metadata:
  author: codegobrrrr9
  version: "0.1.0"
  homepage: https://github.com/codegobrrrr9/agent-receipt
---

# agent-receipt

A plan you approve is a decision, and nothing normally records exactly what you approved, which session got it, or whether the agent then did what you decided. agent-receipt keeps that record, and checks it against the agent's own log.

## Rules

1. **Run the tool, quote what it prints.** For "what did I approve" or "did it follow my decision", run `agent-receipt verify` (or `receipts`, `show <id>`). Do not answer from memory.
2. **Never touch the record.** Do not edit, delete or re-create a receipt, `head.json` or `key.json`. A broken chain is a finding to report.
3. **Never run `setup --apply` without the user's yes in this conversation.** It edits their Claude Code settings. Show the dry run first. If another tool already hooks ExitPlanMode, stop and say so.
4. **Never answer a review yourself.** Do not approve, deny or comment on a plan for the user, and do not open the review page to fill it in.
5. **Say what a receipt is.** It is tamper-evident and can be checked with the public key. It does not prove who was at the keyboard. `DELIVERED` means the log shows the verdict arrived; it does not mean the agent understood it. Comments reach the agent only on Request changes and Deny.
6. If the review page cannot open, the hook prints nothing and Claude Code asks as usual. That is by design: never describe it as an approval.

## Commands

```
agent-receipt setup [--apply] [--scope user|project]   show or write the hook (nothing is written without --apply)
agent-receipt receipts | show <id|seq> | export <id|seq> [--out file]
agent-receipt verify [--no-log] [--json] [--proof file]
agent-receipt demo [--no-open]                         the review page on a made-up plan
```

How the hook, the receipt and the cross-check work, and what is and is not verified: [`references/method.md`](references/method.md).

## Final message shape

```
agent-receipt · 12 receipts, chain ok, head ok · 11 DELIVERED (2 FOLLOWED, 0 DEVIATED), 1 NOT SEEN IN LOG
```
