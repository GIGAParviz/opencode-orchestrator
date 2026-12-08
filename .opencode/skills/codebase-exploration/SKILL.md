---
name: codebase-exploration
description: Use when locating an unfamiliar symbol, tracing callers, or mapping a code path across boundaries without making changes.
---

# Codebase Exploration

1. Start with the exact symbol, route, or error text. Use definitions, reference search, and targeted globs before widening the search.
2. Read the definition, direct callers, and wiring such as exports, route registration, or dependency injection. Follow only the paths relevant to the question.
3. Trace inputs, outputs, and ownership across module, process, or storage boundaries. Use nearby tests to confirm intended behavior; flag runtime wiring you could not verify.

Return the shortest useful map: **entry point → callers or wiring → boundary → destination**. Cite an exact repo-relative `file:line` for each link and distinguish confirmed paths from inferences. Do not edit files.
