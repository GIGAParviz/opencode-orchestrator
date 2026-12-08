# Global Setup & Per-Agent Skills Design

## Intent
Turn `opencode-orchestrator` into a globally installable OpenCode V2 configuration package where:
- Each specialist agent has focused access to its own role-specific skills and relevant community skills.
- Core general skills (`superpowers` and `ponytail`) are shared cleanly.
- A cross-platform setup script installs everything into `~/.config/opencode/` so `orchestrator` works in any directory without project-local `.opencode/` files.

## Approaches Considered
1. **Cross-platform `setup.mjs` (Selected):** Zero-dependency Node.js script (with optional `setup.ps1` / `setup.sh` wrappers) that merges config into `~/.config/opencode/opencode.json` (preserving `mcp`, `plugin`, etc.) and copies `.opencode/skills/*` into `~/.config/opencode/skills/`. Safe JSON/JSONC handling across Windows/macOS/Linux.
2. **OS-specific shell scripts + `skills` path reference:** Fragile JSON merging in bash and breaks if the cloned repo is moved/deleted.

## Design

### 1. Skill Organization & Permissions
In `.opencode/opencode.jsonc`, each agent uses `permissions` with `"action": "skill"` (deny `*` first, then allow shared + role-specific skills; last matching rule wins):
- **Shared across agents:** `using-superpowers`, `verification-before-completion`, `systematic-debugging`, `ponytail`
- **Role-specific allowances:**
  - `orchestrator`: `+ brainstorming, writing-plans, subagent-driven-development, dispatching-parallel-agents, executing-plans, finishing-a-development-branch, using-git-worktrees, test-driven-development`
  - `frontend`: `+ ui-ux-pro-max, ui-styling, design-system, browser, test-driven-development`
  - `backend`: `+ backend-engineering, test-driven-development, review-security`
  - `reviewer`: `+ review-security, review-bugbot, review, ponytail-review, requesting-code-review, receiving-code-review`
  - `tester`: `+ test-driven-development, browser`
  - `planner`: `+ brainstorming, writing-plans, doc-coauthoring`
  - `explorer`: `+ graphify, codebase-exploration`
  - `advanced-developer`: `+ test-driven-development`
  - `architect`: `+ architecture-review, graphify, ponytail-audit, review-security, doc-coauthoring`
  - `lightweight`: shared skills only

### 2. Bundled Skills (`.opencode/skills/`)
Create concise, high-signal `SKILL.md` files for roles without a dedicated installed skill:
- `backend-engineering`: API contracts, input validation at trust boundaries, safe DB/migrations, idempotency, structured error handling.
- `architecture-review`: Tradeoff analysis, blast radius, coupling/cohesion, reversibility, ADR-style output.
- `codebase-exploration`: Fast symbol/caller/boundary mapping with exact `file:line` references without editing.

### 3. Global Installer (`setup.mjs` + `setup.ps1` / `setup.sh`)
- Reads `.opencode/opencode.jsonc` (stripping JSONC comments/trailing commas safely).
- Copies `.opencode/skills/*` to `~/.config/opencode/skills/` (overwriting bundled skill dirs to keep them updated).
- Reads existing `~/.config/opencode/opencode.json` (or `.jsonc`), strips UTF-8 BOM if present, preserves existing keys (`mcp`, custom `providers`, etc.), ensures `superpowers@git+https://github.com/obra/superpowers.git` and `@dietrichgebert/ponytail` are in `plugin`, and merges `$schema`, `default_agent`, `model`, `providers`, and `agents`.
- Checks for external recommended skills (`ui-ux-pro-max`, `graphify`, etc.) in `~/.config/opencode/skills`, `~/.claude/skills`, `~/.agents/skills`; if missing, prints clear one-line install hints (or installs via `npx skills` when `--install-external` is passed).
- Updates `README.md` with setup instructions.
