---
description: Show or verify the receipts of your plan decisions. Runs verify by default; receipts, show <id>, export <id> and setup (a dry run) with an argument.
allowed-tools: Bash(node:*)
---

1. If `$ARGUMENTS` is empty, run `node ${CLAUDE_PLUGIN_ROOT}/skills/agent-receipt/scripts/agent-receipt.js verify` and quote what it prints.
2. Otherwise run `node ${CLAUDE_PLUGIN_ROOT}/skills/agent-receipt/scripts/agent-receipt.js $ARGUMENTS` and quote it as printed.
3. Never add `--apply` to `setup` yourself, and never edit, delete or re-create a receipt or the key. Say what verify found and no more: a receipt shows what was decided and what the log shows the agent was told; it does not show who was at the keyboard.
