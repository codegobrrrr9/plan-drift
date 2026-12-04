---
name: agent-receipt
description: Checks whether a coding agent stayed inside the plan the user approved, and keeps a signed record of each plan decision. `agent-receipt drift` compares the files an approved plan names with the files the agent then edited (from the agent's own session log) and lists edits the plan never mentioned. Background hooks write a signed, hash-chained receipt for each approve or reject; `agent-receipt verify` checks the chain and the log. Use when the user asks what they approved, whether the agent stuck to the plan, what it changed outside the plan, for scope creep, or for proof or an audit trail of plan approvals, or says /agent-receipt.
license: MIT
metadata:
  author: codegobrrrr9
  version: "0.2.0"
  homepage: https://github.com/codegobrrrr9/agent-receipt
---

# agent-receipt

A plan you approve is a decision, and nothing normally records exactly what you approved or whether the agent then stayed inside it. agent-receipt checks the agent's edits against the approved plan and keeps a signed record of the decision.

## Rules

1. **Run the tool, quote what it prints.** For "did it stick to the plan" run `agent-receipt drift`; for "what did I approve" run `agent-receipt verify` (or `receipts`, `show <id>`). Do not answer from memory.
2. **Never touch the record.** Do not edit, delete or re-create a receipt, `head.json` or `key.json`. A broken chain is a finding to report.
3. **Never run `setup --apply` without the user's yes in this conversation.** It edits their Claude Code settings. Show the dry run first.
4. **Never decide for the user.** Do not approve, reject or comment on a plan for them. Never open the optional review page to fill it in.
5. **Say what the drift check is.** It compares file names in the plan with files the agent edited. It cannot see what an edit did, "named but never touched" is often just context, and a plan that names no files cannot be checked (`NO FILES NAMED`, not a pass). Its accuracy is not measured.
6. **Say what a receipt is.** It is tamper-evident and can be checked with the public key. It does not prove who was at the keyboard. `DELIVERED` means the log shows the verdict arrived, not that the agent understood it. A rejection's receipt is written late, from the log (`observed-log`), and comments are not captured in observe mode.

## Commands

```
agent-receipt drift [session-id|file.jsonl] [--json]    did the agent stay inside the approved plan? (needs no setup)
agent-receipt verify [--no-log] [--json] [--proof file] check the chain, then each decision against the agent's own log
agent-receipt receipts | show <id|seq> | export <id|seq> [--out file]
agent-receipt setup [--mode observe|review] [--apply] [--scope user|project]   show or write the hooks (nothing is written without --apply)
agent-receipt settle                                    write receipts for rejected plans still pending, from the log
agent-receipt demo [--no-open]                          the optional review page on a made-up plan
```

How decisions are captured, how the receipt and the drift check work, and what is and is not verified: [`references/method.md`](references/method.md).

## Final message shape

```
agent-receipt · 12 receipts, chain ok, head ok · 9 approved (7 IN PLAN, 2 DRIFT), 3 rejected
```
