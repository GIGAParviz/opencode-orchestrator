import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

const configUrl = new URL('../.opencode/opencode.jsonc', import.meta.url);
const sharedSkills = ['using-superpowers', 'verification-before-completion', 'systematic-debugging', 'ponytail'];
const roleSkills = {
  orchestrator: [
    'brainstorming',
    'writing-plans',
    'subagent-driven-development',
    'dispatching-parallel-agents',
    'executing-plans',
    'finishing-a-development-branch',
    'using-git-worktrees',
    'test-driven-development',
  ],
  planner: ['brainstorming', 'writing-plans', 'doc-coauthoring'],
  backend: ['backend-engineering', 'test-driven-development', 'review-security'],
  reviewer: ['review-security', 'review-bugbot', 'review', 'ponytail-review', 'requesting-code-review', 'receiving-code-review'],
  lightweight: [],
  frontend: ['ui-ux-pro-max', 'ui-styling', 'design-system', 'browser', 'test-driven-development'],
  explorer: ['graphify', 'codebase-exploration'],
  tester: ['test-driven-development', 'browser'],
  'advanced-developer': ['test-driven-development'],
  architect: ['architecture-review', 'graphify', 'ponytail-audit', 'review-security', 'doc-coauthoring'],
};

test('project config is valid JSON and defines all ten agents', async (t) => {
  const { agents } = JSON.parse(readFileSync(configUrl, 'utf8'));
  for (const id of Object.keys(roleSkills)) {
    assert.ok(Object.hasOwn(agents, id), `missing agent: ${id}`);
  }

  const specialistRules = Object.keys(roleSkills)
    .filter((id) => id !== 'orchestrator')
    .map((resource) => ({ action: 'subagent', resource, effect: 'allow' }));

  for (const [id, skills] of Object.entries(roleSkills)) {
    await t.test(`${id} has exactly its ordered permission rules`, () => {
      assert.deepEqual(agents[id].permissions, [
        { action: 'skill', resource: '*', effect: 'deny' },
        ...[...sharedSkills, ...skills].map((resource) => ({ action: 'skill', resource, effect: 'allow' })),
        ...(id === 'orchestrator' ? specialistRules : []),
      ]);
    });
  }

  await t.test('build and plan deny all subagent dispatch', () => {
    for (const id of ['build', 'plan']) {
      assert.deepEqual(agents[id]?.permissions, [{ action: 'subagent', resource: '*', effect: 'deny' }], id);
    }
  });
});

for (const id of ['backend-engineering', 'architecture-review', 'codebase-exploration']) {
  test(`${id} has a bundled SKILL.md with name and description frontmatter`, () => {
    const url = new URL(`skills/${id}/SKILL.md`, configUrl);
    assert.ok(existsSync(url), `missing skills/${id}/SKILL.md`);
    const frontmatter = readFileSync(url, 'utf8').match(/^---\r?\n([\s\S]*?)^---\r?$/m);
    assert.ok(frontmatter?.index === 0, 'missing opening YAML frontmatter');
    assert.match(frontmatter[1], new RegExp(`^name:[ \\t]+${id}[ \\t]*\\r?$`, 'm'));
    assert.match(frontmatter[1], /^description:[ \t]+\S/m);
  });
}
