---
name: architecture-review
description: Use when a design decision changes system boundaries, creates a hard-to-reverse commitment, or has a large blast radius.
---

# Architecture Review

1. State the decision, constraints, and assumptions. Compare viable options, including keeping the current design, against the criteria that matter.
2. Trace the blast radius across callers, teams, data, and operations. Identify what fails together and who owns detection and recovery.
3. Check coupling and cohesion: which components must change together, which invariants belong together, and where ownership is unclear?
4. Check reversibility: explain how to stage rollout, what signals trigger rollback, and which data or contract changes cannot be undone.

Write a short ADR: **Context and constraints → Options and tradeoffs → Recommendation and rationale → Consequences and risks → Rollout, rollback, and open questions.** Cite evidence and distinguish it from assumptions.
