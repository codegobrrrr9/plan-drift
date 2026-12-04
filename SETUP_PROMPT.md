# Setup prompt

Paste this into Claude Code to install agent-receipt:

```
Install agent-receipt from https://github.com/codegobrrrr9/agent-receipt. Follow its AGENTS.md. Rules for the install:
- Run `agent-receipt setup` first and show me the exact hooks it would add and the file it would change. Do not run it with --apply until I say yes.
- Never overwrite an existing hook.
- Never print, open or copy ~/.agent-receipt/key.json.
- When it is installed, run `agent-receipt drift` so I can see the check on my latest session. It reads only the session log.
- Do not approve, reject or comment on a plan for me, ever.
```

Or from a terminal, with no agent:

```bash
npx --yes --allow-git=all github:codegobrrrr9/agent-receipt drift         # works now, nothing installed
npx --yes --allow-git=all github:codegobrrrr9/agent-receipt setup         # dry run
```
