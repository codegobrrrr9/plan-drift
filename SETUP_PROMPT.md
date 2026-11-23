# Setup prompt

Paste this into Claude Code to install agent-receipt:

```
Install agent-receipt from https://github.com/codegobrrrr9/agent-receipt. Follow its AGENTS.md. Rules for the install:
- Run `agent-receipt setup` first and show me the exact hook it would add and the file it would change. Do not run it with --apply until I say yes.
- Never overwrite an existing hook. If another tool already hooks ExitPlanMode (plannotator, for example), stop and tell me.
- Never print, open or copy ~/.agent-receipt/key.json.
- When it is installed, run `agent-receipt demo` so I can see the review page on a made-up plan. Nothing from the demo goes in my real receipt store.
- Do not approve, deny or comment on a plan for me, ever.
```

Or from a terminal, with no agent:

```bash
npx --yes --allow-git=all github:codegobrrrr9/agent-receipt demo
npx --yes --allow-git=all github:codegobrrrr9/agent-receipt setup          # dry run
```
