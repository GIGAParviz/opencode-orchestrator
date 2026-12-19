# OpenCode Task-Routed Orchestrator

A project-local OpenCode V2 configuration with one primary Orchestrator and model-pinned specialist agents. The Orchestrator routes work by task type, keeps the user-facing conversation in one place, and delegates only when useful.

This is a community configuration template, not an official OpenCode or Superpowers project, and it does not install a plugin.

## What it configures

| Role | Model | Typical work |
|---|---|---|
| Orchestrator | `openai/gpt-6.2-sol#medium` | Triage, coordination, and final synthesis |
| Planner | `openai/gpt-6.2-sol#high` | Multi-step plans |
| Backend | `openai/gpt-6.2-sol#medium` | Backend, APIs, and data |
| Reviewer | `openai/gpt-6.2-sol#medium` | Correctness, regressions, and security review |
| Lightweight | `google/gemini-4-hydrogen#low` | Routine, mechanical tasks |
| Explorer | `google/gemini-4-hydrogen#low` | Codebase discovery |
| Frontend | `google/gemini-4-hydrogen#medium` | UI and interaction work |
| Tester | `google/gemini-4-hydrogen#medium` | Test planning and execution |
| Advanced Developer | `google/gemini-4-neon#high` | Difficult coding and debugging |
| Architect | `openai/gpt-6.2-astra#high` | Sensitive architecture and high-risk escalation |

The built-in `Build` and `Plan` agents remain available for manual use. They inherit the session-selected model and are prevented from dispatching subagents, so manual sessions stay on the selected model. New sessions default to Orchestrator.

## Requirements

- OpenCode V2
- Authenticated OpenAI and Google model providers with access to the model IDs above
- Optional: Superpowers skills. They are not bundled; the Orchestrator uses them when discoverable and falls back to its routing instructions if they are unavailable.

## Global Setup (Recommended)

Install the orchestrator, specialist agents, and bundled skills into `~/.config/opencode/` so `orchestrator` works in any directory:

```sh
git clone https://github.com/GIGAParviz/opencode-orchestrator.git
cd opencode-orchestrator
node setup.mjs
```

On Windows PowerShell you can also run `./setup.ps1`, or `./setup.sh` on macOS/Linux.

What `setup.mjs` does:
- Merges `default_agent`, `model`, `providers`, and `agents` into `~/.config/opencode/opencode.json` while preserving existing `mcp`, `plugin`, and other user settings.
- Ensures `superpowers` and `ponytail` plugins are registered.
- Copies bundled role skills from `.opencode/skills/` into `~/.config/opencode/skills/`.
- Checks for recommended external skills (`ui-ux-pro-max`, `graphify`).

Optional flags:
- `--install-external`: prints installation instructions for missing external skills.
- `--config-dir <path>`: installs into a custom OpenCode config directory instead of `~/.config/opencode`.

## Per-Agent Skill Matrix

All agents share these core skills: `using-superpowers`, `verification-before-completion`, `systematic-debugging`, `ponytail`.

Each agent also has role-specific skill permissions (deny `*` first, then allow shared + role-specific skills):

| Agent | Role-specific allowed skills |
|---|---|
| `orchestrator` | `brainstorming`, `writing-plans`, `subagent-driven-development`, `dispatching-parallel-agents`, `executing-plans`, `finishing-a-development-branch`, `using-git-worktrees`, `test-driven-development` |
| `planner` | `brainstorming`, `writing-plans`, `doc-coauthoring` |
| `backend` | `backend-engineering`, `test-driven-development`, `review-security` |
| `reviewer` | `review-security`, `review-bugbot`, `review`, `ponytail-review`, `requesting-code-review`, `receiving-code-review` |
| `lightweight` | Shared skills only |
| `frontend` | `ui-ux-pro-max`, `ui-styling`, `design-system`, `browser`, `test-driven-development` |
| `explorer` | `graphify`, `codebase-exploration` |
| `tester` | `test-driven-development`, `browser` |
| `advanced-developer` | `test-driven-development` |
| `architect` | `architecture-review`, `graphify`, `ponytail-audit`, `review-security`, `doc-coauthoring` |

## Bundled vs External Skills

- **Bundled skills (`.opencode/skills/`)**: `backend-engineering`, `architecture-review`, `codebase-exploration`
- **Recommended external skills**: `superpowers`, `ponytail`, `ui-ux-pro-max`, `graphify`, `review-security`, `review-bugbot`

## Visi Desktop Avatar Plugin

Running `node setup.mjs` also installs the bundled **Visi** OpenCode Desktop plugin (`plugins/visi/`) into `~/.config/opencode/plugins/visi/`.

- Gives each specialist agent a distinct WebGL [visi](https://github.com/joshkim456/visi) character and colour tint.
- Reacts automatically to live session state (`thinking`, `working` as a ball during tool calls, `listening` on prompts/approvals, `delighted` on completion, `unsure` on errors).
- Registers the `visi_express` client MCP tool so models can also explicitly set feelings (`calm`, `warm`, `curious`, `delighted`, etc. or PAD coordinates) and gestures.
- Adds a minimal live strip above the composer (`composer.before`) with the active agent face, animated flow arrows and subagent task chips; auto-hides when idle.
- Adds a slim summary under each assistant turn (`session.message.footer`) listing the subagents that worked on it.
- Enable it in OpenCode Desktop under **Settings > Extensions > Plugins** (approve the `embeds` capability), then toggle the side panel from the **Visi** titlebar button or `/visi`.

## Project-Local Use

Clone this repository and start OpenCode from its directory:

```sh
git clone https://github.com/GIGAParviz/opencode-orchestrator.git
cd opencode-orchestrator
opencode
```

The config is project-local at `.opencode/opencode.jsonc`; it does not replace your global OpenCode config. To use it in an existing project, copy that file's settings into the project's `.opencode/opencode.jsonc`, preserving the project's existing configuration.

Configuration changes normally reload automatically. Use `/reload` if needed, then start a new session for the default Orchestrator to take effect.

## Try it

Send a normal request without naming agents or models, for example:

> Build a small task manager where I can add tasks, mark them complete, and delete them. Keep the interface responsive, use the project's existing stack, and add appropriate tests.

To use Superpowers' task-by-task implementer/reviewer workflow, install its skills separately and ask OpenCode to use `subagent-driven-development`. Check the child agent IDs in the session activity to see which specialist was selected; each agent ID is pinned to the model shown in the table.

## Manual model choice

For one session, choose a model with `/models`, then choose `Build` or `Plan` with `/agents`. The global default is unchanged; a new session starts with Orchestrator again.

## Security

This repository intentionally contains no credentials. Authenticate providers in OpenCode itself; never commit API keys, `auth.json`, `service.json`, `.env` files, logs, or personal backups.

Review the model IDs and provider access for your account before using the template. Model availability and naming can change.
