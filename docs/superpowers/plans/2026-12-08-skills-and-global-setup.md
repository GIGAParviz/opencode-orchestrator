# Global Setup & Per-Agent Skills Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-agent skill permissions, bundled role skills, and a cross-platform global installer (`setup.mjs`) so `opencode-orchestrator` works globally in any directory.

**Architecture:** Bundled role skills live in `.opencode/skills/<id>/SKILL.md` and per-agent `skill` permissions live in `.opencode/opencode.jsonc`. A zero-dependency Node.js installer (`setup.mjs`) safely merges the config into `~/.config/opencode/opencode.json` (preserving existing user settings) and copies bundled skills into `~/.config/opencode/skills/`.

**Tech Stack:** OpenCode V2 JSONC config, Markdown `SKILL.md`, Node.js (ESM, `node:test`, `node:assert`, `node:fs`, `node:path`), PowerShell/Bash wrappers.

**Spec:** `docs/superpowers/specs/2026-12-08-skills-and-global-setup-design.md`

## Global Constraints
- Zero external npm dependencies for `setup.mjs`.
- Must work on Windows, macOS, and Linux.
- Must preserve existing user `mcp`, `plugin`, and unrelated top-level keys in `~/.config/opencode/opencode.json(c)`.
- Must handle UTF-8 BOM and JSONC comments/trailing commas without corrupting URLs inside string literals (e.g. `https://...`).

## Review Focus
1. Existing `~/.config/opencode/opencode.json` starts with UTF-8 BOM (`\uFEFF`) -> `setup.mjs` must strip BOM before `JSON.parse` and write clean UTF-8 without BOM.
2. String literals containing `//` (such as `"https://opencode.ai/config.json"`) -> JSONC comment stripper must NOT strip inside strings.
3. Re-running `setup.mjs` twice -> `plugin` entries must not be duplicated and existing `mcp` servers must remain intact.
4. Target `~/.config/opencode/` does not exist yet on a fresh machine -> `setup.mjs` must create `configDir` and `skills/` recursively.
5. `opencode.jsonc` vs `opencode.json` in `configDir` -> if `opencode.json` exists, update it; else if `opencode.jsonc` exists, read it and write/update `opencode.json` (or `opencode.json` on fresh install).

---

### Task 1: Bundled Role Skills & Per-Agent Skill Permissions

**Files:**
- Create: `.opencode/skills/backend-engineering/SKILL.md`
- Create: `.opencode/skills/architecture-review/SKILL.md`
- Create: `.opencode/skills/codebase-exploration/SKILL.md`
- Modify: `.opencode/opencode.jsonc`
- Test: `tests/config.test.mjs`

**Interfaces:**
- Produces: `.opencode/opencode.jsonc` with `agents.<id>.permissions` containing `action: "skill"` rules (`deny *` then `allow` rules) for all 10 agents, and 3 `SKILL.md` files under `.opencode/skills/`.

- [ ] **Step 1: Write the failing config & skill validation test**

Create `tests/config.test.mjs` testing:
1. `.opencode/opencode.jsonc` parses cleanly and defines all 10 agents (`orchestrator`, `planner`, `backend`, `reviewer`, `lightweight`, `frontend`, `explorer`, `tester`, `advanced-developer`, `architect`).
2. Each of the 10 agents has `{ action: "skill", resource: "*", effect: "deny" }` before its `allow` skill rules.
3. `frontend` allows `ui-ux-pro-max`, `backend` allows `backend-engineering`, `architect` allows `architecture-review`, `explorer` allows `codebase-exploration` and `graphify`.
4. All 3 bundled `SKILL.md` files exist and contain YAML frontmatter with `name:` and `description:`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/config.test.mjs`
Expected: FAIL (missing test/skills/skill permissions).

- [ ] **Step 3: Create the 3 bundled `SKILL.md` files**

Create `.opencode/skills/backend-engineering/SKILL.md`, `.opencode/skills/architecture-review/SKILL.md`, and `.opencode/skills/codebase-exploration/SKILL.md` with clear frontmatter (`name`, `description`) and concise, actionable checklists.

- [ ] **Step 4: Update `.opencode/opencode.jsonc` with per-agent `skill` permissions**

Add `skill` permission rules (`deny *` followed by shared `using-superpowers`, `verification-before-completion`, `systematic-debugging`, `ponytail`, plus role-specific skills) to all 10 agents while keeping existing `subagent` permissions on `orchestrator`, `build`, and `plan`.

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test tests/config.test.mjs`
Expected: PASS

---

### Task 2: Cross-Platform Global Installer (`setup.mjs`, `setup.ps1`, `setup.sh`)

**Files:**
- Create: `setup.mjs`
- Create: `setup.ps1`
- Create: `setup.sh`
- Test: `tests/setup.test.mjs`

**Interfaces:**
- Consumes: `.opencode/opencode.jsonc` and `.opencode/skills/*` from Task 1.
- Produces: `stripJsonc(text: string) -> string`, `mergeConfig(existing: object, template: object) -> object`, `install({ repoDir, configDir, installExternal }) -> { configPath, installedSkills, missingExternalSkills }`.

- [ ] **Step 1: Write the failing tests in `tests/setup.test.mjs`**

Test all 5 Review Focus cases using `node:test`, `node:assert`, and `fs.mkdtempSync`:
1. `stripJsonc` strips `//` line comments, `/* */` block comments, and trailing commas while preserving `"https://opencode.ai/config.json"`.
2. Fresh install into empty `configDir` creates `opencode.json` and copies all 3 bundled skills to `<configDir>/skills/`.
3. Merge into existing `opencode.json` with UTF-8 BOM (`\uFEFF`), custom `mcp`, and existing `plugin` preserves `mcp`, strips BOM, and appends missing plugins without duplicates.
4. Re-running `install()` is idempotent (no duplicate plugins, updated skills).
5. `missingExternalSkills` reports `ui-ux-pro-max` when absent in skill search dirs.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/setup.test.mjs`
Expected: FAIL (`Cannot find module '../setup.mjs'`).

- [ ] **Step 3: Implement `setup.mjs`, `setup.ps1`, and `setup.sh`**

Implement `stripJsonc`, `mergeConfig`, and `install` in `setup.mjs` with a clean CLI entrypoint (`node setup.mjs [--config-dir <path>] [--install-external]`), plus `setup.ps1` and `setup.sh` wrappers.

- [ ] **Step 4: Run all tests to verify they pass**

Run: `node --test tests/config.test.mjs tests/setup.test.mjs`
Expected: PASS

---

### Task 3: Documentation & Global Install Verification

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update `README.md`**

Document one-command global setup (`node setup.mjs`, `./setup.ps1`, `./setup.sh`), the per-agent skill matrix, and recommended external skills (`superpowers`, `ponytail`, `ui-ux-pro-max`, `graphify`).

- [ ] **Step 2: Run `node setup.mjs` on the local machine & verify**

Run: `node setup.mjs`
Verify `C:\Users\ASUS\.config\opencode\opencode.json` is valid JSON, preserves `mcp.servers.browse`, includes `agents`, and `C:\Users\ASUS\.config\opencode\skills\` contains `backend-engineering`, `architecture-review`, `codebase-exploration`.

- [ ] **Step 3: Run full test suite**

Run: `node --test tests/*.test.mjs`
Expected: All tests PASS.
