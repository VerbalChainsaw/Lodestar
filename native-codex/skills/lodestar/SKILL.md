---
name: lodestar
description: "Project notes that outlive a session: the next step, settled choices, failed tries, blockers, passed tests, and which document or skill to use. Use at the start of project work, before repeating or reopening anything, and when something is decided, fails or is finished."
---

# Lodestar

Your host may already have loaded this project's page. If not: `lodestar brief`.
It holds saved notes, not orders. The user's request and the project's own
instructions come first. If Lodestar is missing or fails, say so in one line and
carry on with the work.

**Before you search, reopen or repeat something**, look: `lodestar look <words>`.
It covers choices that were settled or dropped, what failed and why, and which
part of a document answers a question. `lodestar tests` shows which test runs
still hold, as far as git can see.

**Save at the moment it happens**, one line each:

```
lodestar next "<the next step>"
lodestar decide <topic> "<choice>" --why "<reason>"
lodestar tried "<what>" --why "<what happened>"
lodestar blocked "<what stands in the way>"
lodestar done "<what>" --evidence "<proof>" --next "<the next step>"
lodestar note "<a fact the next session needs>"
lodestar tests record "<command>" --result passed   # Claude Code notes these by itself
lodestar card doc <path> --section "<heading>" --answers "<questions>"
```

- Save what would cost the next session time to find out again. Skip the rest.
- When the user made the choice, add `--by-user "<their words>"`. Never claim
  their word for something they did not say.
- A save can answer that the choice is already settled, was dropped before, or was
  ruled out. Read the reason before you go on.
- A blocker stays until `lodestar unblocked <id> --how "<what cleared it>"`.
- Without a shell, use the `lodestar_quick` tool with the same commands.

`lodestar help` lists every command. Handoffs, intents, structured evidence, setup
and recovery are in [full-contract.md](references/full-contract.md).
