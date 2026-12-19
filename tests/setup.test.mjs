import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs, { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { install, mergeConfig, stripJsonc } from '../setup.mjs';

const repoDir = fileURLToPath(new URL('..', import.meta.url));
const superpowers = 'superpowers@git+https://github.com/obra/superpowers.git';
const ponytail = '@dietrichgebert/ponytail';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'opencode-setup-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { repoDir, configDir: join(root, 'global config', 'opencode'), homeDir: root };
}

test('stripJsonc removes BOM, comments and trailing commas outside strings', () => {
  const jsonc = '\uFEFF' + String.raw`{
    // header
    "$schema": "https://opencode.ai/config.json",
    "message": "\"quoted\" // still text /* also text */",
    "values": ["comma,]", 1, /* comment */ ],
  }`;
  assert.deepEqual(JSON.parse(stripJsonc(jsonc)), {
    $schema: 'https://opencode.ai/config.json',
    message: '"quoted" // still text /* also text */',
    values: ['comma,]', 1],
  });
});

test('mergeConfig updates managed keys without dropping unrelated settings', () => {
  const existing = {
    $schema: 'old-schema',
    default_agent: 'custom',
    model: 'google/custom',
    mcp: { servers: { browse: {} } },
    providers: {
      google: { models: { custom: {} } },
      openai: {
        label: 'OpenAI',
        models: { other: {}, sol: { settings: { reasoningEffort: 'low', custom: true } } },
      },
    },
    agents: { custom: { mode: 'subagent' }, orchestrator: { mode: 'subagent' } },
    plugin: ['custom-plugin', superpowers],
  };
  const template = {
    $schema: 'https://opencode.ai/config.json',
    default_agent: 'orchestrator',
    model: 'openai/sol',
    providers: { openai: { models: { sol: { settings: { reasoningEffort: 'medium' } } } } },
    agents: { orchestrator: { mode: 'primary' } },
  };

  assert.deepEqual(mergeConfig(existing, template), {
    $schema: 'https://opencode.ai/config.json',
    default_agent: 'orchestrator',
    model: 'openai/sol',
    mcp: { servers: { browse: {} } },
    providers: {
      google: { models: { custom: {} } },
      openai: {
        label: 'OpenAI',
        models: { other: {}, sol: { settings: { reasoningEffort: 'medium', custom: true } } },
      },
    },
    agents: { custom: { mode: 'subagent' }, orchestrator: { mode: 'primary' } },
    plugin: ['custom-plugin', superpowers, ponytail],
  });
});

test('mergeConfig preserves existing agent fields and appends unique template permissions', () => {
  const editDeny = { action: 'edit', resource: '*', effect: 'deny' };
  const dispatchDeny = { action: 'subagent', resource: '*', effect: 'deny' };
  const dispatchAllow = { action: 'subagent', resource: '*', effect: 'allow' };
  const skillAllow = { action: 'skill', resource: '*', effect: 'allow' };
  const existing = { agents: { build: { custom: true, permissions: [editDeny, dispatchDeny, dispatchAllow] } } };
  const template = {
    agents: { build: { permissions: [{ effect: 'deny', resource: '*', action: 'subagent' }, skillAllow] } },
  };

  assert.deepEqual(mergeConfig(existing, template).agents.build, {
    custom: true,
    permissions: [editDeny, dispatchAllow, dispatchDeny, skillAllow],
  });
});

test('mergeConfig keeps the configured plugin tuple without adding a duplicate required plugin', () => {
  const configured = [ponytail, { level: 'lite' }];
  assert.deepEqual(mergeConfig({ plugin: [configured] }, {}).plugin, [configured, superpowers]);
});

test('mergeConfig recognizes required plugin specifiers across legacy and native entries', () => {
  const configured = { package: superpowers, options: { custom: true } };
  const merged = mergeConfig({
    plugin: [[ponytail, { level: 'lite' }]],
    plugins: [configured],
  }, {});

  assert.equal(Object.hasOwn(merged, 'plugin'), false);
  assert.deepEqual(merged.plugins, [{ package: ponytail, options: { level: 'lite' } }, configured]);
});

test('fresh install creates the config and copies bundled skills', (t) => {
  const options = fixture(t);
  const { configPath, installedSkills } = install(options);
  const config = JSON.parse(readFileSync(configPath, 'utf8'));

  assert.equal(configPath, join(options.configDir, 'opencode.json'));
  assert.equal(config.default_agent, 'orchestrator');
  assert.equal(config.agents.orchestrator.mode, 'primary');
  assert.deepEqual(config.plugin, [superpowers, ponytail]);
  for (const name of ['backend-engineering', 'architecture-review', 'codebase-exploration']) {
    assert.ok(installedSkills.includes(name), `missing installed skill: ${name}`);
    assert.equal(
      readFileSync(join(options.configDir, 'skills', name, 'SKILL.md'), 'utf8'),
      readFileSync(join(repoDir, '.opencode', 'skills', name, 'SKILL.md'), 'utf8'),
    );
  }
});

test('install preserves existing MCP settings and plugins in BOM-free formatted JSON', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const mcp = { servers: { browse: { command: 'browse' } } };
  writeFileSync(join(options.configDir, 'opencode.json'), '\uFEFF' + JSON.stringify({ mcp, plugin: [ponytail] }));
  const { configPath } = install(options);
  const text = readFileSync(configPath, 'utf8');
  const config = JSON.parse(text);
  assert.equal(text, JSON.stringify(config, null, 2) + '\n');
  assert.deepEqual(config.mcp, mcp);
  assert.deepEqual(config.plugin, [ponytail, superpowers]);
});

test('repeat installs are idempotent and replace only bundled skill directories', (t) => {
  const options = fixture(t);
  const { configPath } = install(options);
  const before = readFileSync(configPath, 'utf8');
  const skillsDir = join(options.configDir, 'skills');
  const bundled = join(skillsDir, 'backend-engineering');
  const custom = join(skillsDir, 'custom');
  mkdirSync(custom);
  writeFileSync(join(custom, 'SKILL.md'), 'custom');
  writeFileSync(join(bundled, 'SKILL.md'), 'outdated');
  writeFileSync(join(bundled, 'obsolete.txt'), 'stale');

  install(options);

  assert.equal(readFileSync(configPath, 'utf8'), before);
  assert.deepEqual(JSON.parse(before).plugin, [superpowers, ponytail]);
  assert.equal(readFileSync(join(custom, 'SKILL.md'), 'utf8'), 'custom');
  assert.equal(existsSync(join(bundled, 'obsolete.txt')), false);
  assert.equal(
    readFileSync(join(bundled, 'SKILL.md'), 'utf8'),
    readFileSync(join(repoDir, '.opencode', 'skills', 'backend-engineering', 'SKILL.md'), 'utf8'),
  );
});

test('install reports missing external skills and checks all three skill locations', (t) => {
  const options = fixture(t);
  assert.deepEqual(install(options).missingExternalSkills, ['ui-ux-pro-max', 'graphify']);

  const configSkill = join(options.configDir, 'skills', 'ui-ux-pro-max');
  writeFileSync(configSkill, 'not a skill directory');
  assert.deepEqual(install(options).missingExternalSkills, ['ui-ux-pro-max', 'graphify']);
  rmSync(configSkill);
  mkdirSync(configSkill);
  assert.deepEqual(install(options).missingExternalSkills, ['ui-ux-pro-max', 'graphify']);
  mkdirSync(join(configSkill, 'SKILL.md'));
  assert.deepEqual(install(options).missingExternalSkills, ['ui-ux-pro-max', 'graphify']);
  rmSync(join(configSkill, 'SKILL.md'), { recursive: true });
  writeFileSync(join(configSkill, 'SKILL.md'), 'installed');
  assert.deepEqual(install(options).missingExternalSkills, ['graphify']);

  const claudeSkill = join(options.homeDir, '.claude', 'skills', 'graphify');
  mkdirSync(claudeSkill, { recursive: true });
  writeFileSync(join(claudeSkill, 'SKILL.md'), 'installed');
  assert.deepEqual(install(options).missingExternalSkills, []);

  rmSync(configSkill, { recursive: true });
  const agentsSkill = join(options.homeDir, '.agents', 'skills', 'ui-ux-pro-max');
  mkdirSync(agentsSkill, { recursive: true });
  writeFileSync(join(agentsSkill, 'SKILL.md'), 'installed');
  assert.deepEqual(install(options).missingExternalSkills, []);
});

test('install migrates JSONC to active JSON when no JSON file exists', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const fallback = '\uFEFF{ // legacy config\n "default_agent": "build", "mcp": {"servers": {"browse": {"command": "browse",},},},\n}\n';
  const fallbackPath = join(options.configDir, 'opencode.jsonc');
  writeFileSync(fallbackPath, fallback);

  const { configPath } = install(options);

  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  assert.equal(config.default_agent, 'orchestrator');
  assert.deepEqual(config.mcp, {
    servers: { browse: { command: 'browse' } },
  });
  assert.equal(existsSync(fallbackPath), false);
  assert.equal(readFileSync(`${fallbackPath}.bak`, 'utf8'), fallback);
});

test('install combines JSONC and JSON before backing up the active JSONC file', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const configPath = join(options.configDir, 'opencode.json');
  const jsoncPath = join(options.configDir, 'opencode.jsonc');
  const jsonc = JSON.stringify({
    default_agent: 'build',
    mcp: { servers: { browse: { command: 'jsonc-wins' }, graphify: {} } },
    plugin: [[ponytail, { level: 'lite' }]],
  });
  writeFileSync(configPath, JSON.stringify({
    mcp: { servers: { browse: { command: 'json', enabled: true } } },
    plugin: ['custom-plugin'],
  }));
  writeFileSync(jsoncPath, jsonc);

  install(options);

  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  assert.equal(config.default_agent, 'orchestrator');
  assert.deepEqual(config.mcp, { servers: { browse: { command: 'jsonc-wins' }, graphify: {} } });
  assert.deepEqual(config.plugin, ['custom-plugin', [ponytail, { level: 'lite' }], superpowers]);
  assert.equal(existsSync(jsoncPath), false);
  assert.equal(readFileSync(`${jsoncPath}.bak`, 'utf8'), jsonc);
  assert.equal(install(options).configPath, configPath);
  assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')), config);
});

test('migration replaces an overlapping MCP server without carrying credentials to its new URL', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const graphify = { type: 'local', command: ['graphify'] };
  writeFileSync(join(options.configDir, 'opencode.json'), JSON.stringify({
    mcp: { timeout: { startup: 500 }, servers: {
      browse: { type: 'remote', url: 'https://old.example', headers: { Authorization: 'Bearer secret' } },
      graphify,
    } },
  }));
  writeFileSync(join(options.configDir, 'opencode.jsonc'), JSON.stringify({
    mcp: { timeout: { catalog: 1000 }, servers: { browse: { type: 'remote', url: 'https://new.example' } } },
  }));

  const { configPath } = install(options);

  assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).mcp, {
    timeout: { startup: 500, catalog: 1000 },
    servers: { browse: { type: 'remote', url: 'https://new.example' }, graphify },
  });
});

test('migration replaces legacy MCP servers across both layouts without retaining credentials', (t) => {
  const options = fixture(t);
  const stale = { type: 'remote', url: 'https://old.example', headers: { Authorization: 'Bearer secret' } };
  const fresh = { type: 'remote', url: 'https://new.example' };
  const unrelated = { type: 'local', command: ['graphify'] };
  const cases = [
    ['legacy-to-native', { browse: stale }, { servers: { browse: fresh } }, { servers: { browse: fresh } }],
    ['native-to-legacy', { servers: { browse: stale } }, { browse: fresh }, { servers: {}, browse: fresh }],
    ['legacy-to-legacy', { browse: stale }, { browse: fresh }, { browse: fresh }],
    ['legacy-server-named-servers', { servers: stale }, { servers: fresh }, { servers: { servers: fresh } }],
    ['legacy-server-named-timeout', { servers: { timeout: stale }, timeout: { catalog: 1000 } },
      { timeout: { ...fresh, enabled: false, timeout: 500, oauth: { clientId: 'test-client' } } },
      { timeout: { catalog: 1000 }, servers: { timeout: {
        ...fresh, disabled: true, timeout: { startup: 500, catalog: 500, execution: 500 }, oauth: { client_id: 'test-client' },
      } } }],
  ];

  for (const [label, json, jsonc, expected] of cases) {
    const configDir = join(options.configDir, label);
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, 'opencode.json'), JSON.stringify({ mcp: { ...json, graphify: unrelated } }));
    writeFileSync(join(configDir, 'opencode.jsonc'), JSON.stringify({ mcp: jsonc }));

    const { configPath } = install({ ...options, configDir });

    assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).mcp, { ...expected, graphify: unrelated }, label);
  }
});

test('migration ignores enabled-only legacy MCP stubs over earlier server definitions', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const browse = { type: 'local', command: ['browse'] };
  const graphify = { type: 'local', command: ['graphify'] };
  writeFileSync(join(options.configDir, 'opencode.json'), JSON.stringify({
    mcp: { servers: { browse }, graphify },
  }));
  writeFileSync(join(options.configDir, 'opencode.jsonc'), JSON.stringify({
    mcp: { browse: { enabled: true, timeout: 1000 }, graphify: { enabled: false } },
  }));

  const { configPath } = install(options);

  assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).mcp, {
    servers: { browse },
    graphify,
  });
});

test('migration ignores legacy MCP stubs under reserved keys like timeout and servers', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const browse = { type: 'local', command: ['browse'] };
  writeFileSync(join(options.configDir, 'opencode.json'), JSON.stringify({
    mcp: { timeout: { startup: 1500 }, servers: { browse } },
  }));
  writeFileSync(join(options.configDir, 'opencode.jsonc'), JSON.stringify({
    mcp: { timeout: { enabled: false }, servers: { enabled: false } },
  }));

  const { configPath } = install(options);

  assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).mcp, {
    timeout: { startup: 1500 },
    servers: { browse },
  });
});

test('migration preserves global permissions in OpenCode load order', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const edit = { action: 'edit', resource: '*', effect: 'deny' };
  const shell = { action: 'shell', resource: '*', effect: 'deny' };
  writeFileSync(join(options.configDir, 'opencode.json'), JSON.stringify({ permissions: [edit] }));
  writeFileSync(join(options.configDir, 'opencode.jsonc'), JSON.stringify({ permissions: [shell] }));

  const { configPath } = install(options);

  assert.deepEqual(JSON.parse(readFileSync(configPath, 'utf8')).permissions, [edit, shell]);
});

test('migration puts legacy and native permission arrays in one ruleset in load order', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const read = { action: 'read', resource: '*', effect: 'allow' };
  const allowEdit = { action: 'edit', resource: '*', effect: 'allow' };
  const denyEdit = { action: 'edit', resource: '*', effect: 'deny' };
  const shell = { action: 'shell', resource: '*', effect: 'deny' };
  writeFileSync(join(options.configDir, 'opencode.json'), JSON.stringify({ permission: [read], permissions: [allowEdit] }));
  writeFileSync(join(options.configDir, 'opencode.jsonc'), JSON.stringify({ permission: [denyEdit], permissions: [shell] }));

  const { configPath } = install(options);
  const config = JSON.parse(readFileSync(configPath, 'utf8'));

  assert.equal(Object.hasOwn(config, 'permission'), false);
  assert.deepEqual(config.permissions, [read, allowEdit, denyEdit, shell]);
});

test('migration normalizes legacy permission objects and strings into ordered permissions', (t) => {
  const options = fixture(t);
  const allowEdit = { action: 'edit', resource: '*', effect: 'allow' };
  const denyEdit = { action: 'edit', resource: '*', effect: 'deny' };
  const allowShell = { action: 'shell', resource: '*', effect: 'allow' };
  const denyShell = { action: 'shell', resource: '*', effect: 'deny' };

  const editDir = join(options.configDir, 'edit-override');
  mkdirSync(editDir, { recursive: true });
  writeFileSync(join(editDir, 'opencode.json'), JSON.stringify({ permissions: [allowEdit] }));
  writeFileSync(join(editDir, 'opencode.jsonc'), JSON.stringify({ permission: { edit: 'deny' } }));

  const { configPath: editConfigPath } = install({ ...options, configDir: editDir });
  const editConfig = JSON.parse(readFileSync(editConfigPath, 'utf8'));
  assert.equal(Object.hasOwn(editConfig, 'permission'), false);
  assert.deepEqual(editConfig.permissions, [allowEdit, denyEdit]);
  assert.deepEqual(editConfig.permissions.at(-1), denyEdit);

  const shellDir = join(options.configDir, 'bash-to-shell');
  mkdirSync(shellDir, { recursive: true });
  writeFileSync(join(shellDir, 'opencode.json'), JSON.stringify({ permissions: [allowShell] }));
  writeFileSync(join(shellDir, 'opencode.jsonc'), JSON.stringify({ permission: { bash: 'deny' } }));

  const { configPath: shellConfigPath } = install({ ...options, configDir: shellDir });
  const shellConfig = JSON.parse(readFileSync(shellConfigPath, 'utf8'));
  assert.equal(Object.hasOwn(shellConfig, 'permission'), false);
  assert.deepEqual(shellConfig.permissions, [allowShell, denyShell]);
  assert.deepEqual(shellConfig.permissions.at(-1), denyShell);

  const mixedDir = join(options.configDir, 'string-and-nested');
  mkdirSync(mixedDir, { recursive: true });
  writeFileSync(join(mixedDir, 'opencode.json'), JSON.stringify({
    permission: 'ask',
    permissions: [{ action: 'read', resource: '*', effect: 'allow' }],
  }));
  writeFileSync(join(mixedDir, 'opencode.jsonc'), JSON.stringify({
    permission: { write: 'deny', task: 'ask', bash: { 'rm *': 'deny' } },
  }));

  const { configPath: mixedConfigPath } = install({ ...options, configDir: mixedDir });
  const mixedConfig = JSON.parse(readFileSync(mixedConfigPath, 'utf8'));
  assert.equal(Object.hasOwn(mixedConfig, 'permission'), false);
  assert.deepEqual(mixedConfig.permissions, [
    { action: '*', resource: '*', effect: 'ask' },
    { action: 'read', resource: '*', effect: 'allow' },
    denyEdit,
    { action: 'subagent', resource: '*', effect: 'ask' },
    { action: 'shell', resource: 'rm *', effect: 'deny' },
  ]);
});

test('migration preserves plugin additions, disables and legacy entries in load order on rerun', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const add = { package: 'acme.reviewer' };
  const disable = '-acme.reviewer';
  const oldOptions = { package: 'legacy-reviewer', options: { level: 'lite' } };
  const newOptions = { package: 'legacy-reviewer', options: { level: 'full' } };
  writeFileSync(join(options.configDir, 'opencode.json'), JSON.stringify({
    plugins: [add], plugin: [[oldOptions.package, oldOptions.options]],
  }));
  writeFileSync(join(options.configDir, 'opencode.jsonc'), JSON.stringify({
    plugins: ['-acme.other'], plugin: [disable, [newOptions.package, newOptions.options]],
  }));

  for (let run = 0; run < 2; run++) {
    const { configPath } = install(options);
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    assert.equal(Object.hasOwn(config, 'plugin'), false);
    assert.deepEqual(config.plugins, [oldOptions, add, disable, newOptions, '-acme.other', superpowers, ponytail]);
  }
});

test('install warns about malformed JSONC without moving it when JSON is valid', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const jsoncPath = join(options.configDir, 'opencode.jsonc');
  const malformed = 'bad-config-secret';
  writeFileSync(join(options.configDir, 'opencode.json'), JSON.stringify({ mcp: { servers: {} } }));
  writeFileSync(jsoncPath, malformed);
  const warn = t.mock.method(console, 'warn', () => {});

  const { configPath } = install(options);
  const config = JSON.parse(readFileSync(configPath, 'utf8'));

  assert.equal(config.default_agent, 'orchestrator');
  assert.deepEqual(config.mcp, { servers: {} });
  assert.equal(readFileSync(jsoncPath, 'utf8'), malformed);
  assert.equal(existsSync(`${jsoncPath}.bak`), false);
  assert.equal(warn.mock.callCount(), 1);
  const [warning] = warn.mock.calls[0].arguments;
  assert.match(warning, /malformed.*opencode\.jsonc/i);
  assert.doesNotMatch(warning, /bad-config-secret/);
});

test('install still rejects malformed JSONC if there is no JSON to fall back to', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const jsoncPath = join(options.configDir, 'opencode.jsonc');
  const malformed = '{,}';
  writeFileSync(jsoncPath, malformed);

  assert.throws(() => install(options), /opencode\.jsonc/);
  assert.equal(readFileSync(jsoncPath, 'utf8'), malformed);
  assert.equal(existsSync(join(options.configDir, 'opencode.json')), false);
});

test('install retains an earlier JSONC backup when a new JSONC file is migrated', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const jsoncPath = join(options.configDir, 'opencode.jsonc');
  writeFileSync(`${jsoncPath}.bak`, 'prior backup');
  writeFileSync(jsoncPath, '{}');

  install(options);

  assert.equal(existsSync(jsoncPath), false);
  assert.equal(readFileSync(`${jsoncPath}.bak`, 'utf8'), 'prior backup');
  assert.equal(readFileSync(`${jsoncPath}.bak.1`, 'utf8'), '{}');
});

test('migration preserves the original JSONC when both names refer to the same file', (t) => {
  const options = fixture(t);
  const original = '{ "default_agent": "build" }\n';

  for (const symlinkName of ['opencode.json', 'opencode.jsonc']) {
    const configDir = join(options.configDir, symlinkName);
    mkdirSync(configDir, { recursive: true });
    const symlink = join(configDir, symlinkName);
    const target = join(configDir, symlinkName === 'opencode.json' ? 'opencode.jsonc' : 'opencode.json');
    writeFileSync(target, original);
    try {
      symlinkSync(target, symlink, 'file');
    } catch (error) {
      if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
      t.skip('Windows file symlinks are unavailable');
      return;
    }

    const { configPath } = install({ ...options, configDir });

    assert.equal(JSON.parse(readFileSync(configPath, 'utf8')).default_agent, 'orchestrator');
    assert.equal(existsSync(join(configDir, 'opencode.jsonc')), false);
    assert.equal(readFileSync(join(configDir, 'opencode.jsonc.bak'), 'utf8'), original);
  }
});

test('install leaves malformed existing config untouched', (t) => {
  const options = fixture(t);
  mkdirSync(options.configDir, { recursive: true });
  const configPath = join(options.configDir, 'opencode.json');
  const original = '{,}';
  writeFileSync(configPath, original);

  assert.throws(() => install(options), /opencode\.json/);
  assert.equal(readFileSync(configPath, 'utf8'), original);
  assert.equal(existsSync(join(options.configDir, 'skills')), false);
});

test('install rejects overlaps in both directions before changing any files', (t) => {
  const { homeDir } = fixture(t);
  const copiedRepo = join(homeDir, 'repo');
  const templateDir = join(copiedRepo, '.opencode');
  cpSync(join(repoDir, '.opencode'), templateDir, { recursive: true });
  const skillPath = join(templateDir, 'skills', 'backend-engineering', 'SKILL.md');
  const original = readFileSync(skillPath, 'utf8');
  const nestedConfig = join(dirname(skillPath), 'nested-config');
  const linkedConfig = join(homeDir, 'linked-skills');
  mkdirSync(linkedConfig);
  symlinkSync(join(templateDir, 'skills'), join(linkedConfig, 'skills'), process.platform === 'win32' ? 'junction' : 'dir');

  for (const configDir of [nestedConfig, templateDir, copiedRepo, linkedConfig]) {
    assert.throws(() => install({ repoDir: copiedRepo, configDir, homeDir }), /overlap/i);
    assert.equal(existsSync(join(configDir, 'opencode.json')), false);
  }

  assert.equal(existsSync(nestedConfig), false);
  assert.equal(existsSync(join(templateDir, 'opencode.jsonc')), true);
  assert.equal(readFileSync(skillPath, 'utf8'), original);
});

test('a failed skill copy leaves the installed version intact', (t) => {
  const options = fixture(t);
  const skillPath = join(options.configDir, 'skills', 'architecture-review', 'SKILL.md');
  mkdirSync(dirname(skillPath), { recursive: true });
  writeFileSync(skillPath, 'previous version');
  const copy = t.mock.method(fs, 'cpSync', () => { throw new Error('simulated copy failure'); });
  syncBuiltinESMExports();

  try {
    assert.throws(() => install(options), /simulated copy failure/);
    assert.equal(readFileSync(skillPath, 'utf8'), 'previous version');
  } finally {
    copy.mock.restore();
    syncBuiltinESMExports();
  }
});

test('CLI honors --config-dir and gives external skill installation hints', (t) => {
  const { configDir, homeDir } = fixture(t);
  const output = execFileSync(process.execPath, [
    join(repoDir, 'setup.mjs'), '--config-dir', configDir, '--install-external',
  ], { cwd: homeDir, env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir }, encoding: 'utf8' });

  assert.ok(output.includes(join(configDir, 'opencode.json')));
  assert.match(output, /backend-engineering/);
  for (const skill of ['ui-ux-pro-max', 'graphify']) {
    assert.match(output, new RegExp(`Install ${skill}:`));
  }
  assert.ok(existsSync(join(configDir, 'opencode.json')));
});

test('CLI rejects a missing --config-dir value before changing the default config', (t) => {
  const { homeDir } = fixture(t);
  const result = spawnSync(process.execPath, [join(repoDir, 'setup.mjs'), '--config-dir'], {
    env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir },
    encoding: 'utf8',
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /--config-dir/);
  assert.equal(existsSync(join(homeDir, '.config', 'opencode', 'opencode.json')), false);
});

test('Windows PowerShell forwards a spaced path ending in a backslash and propagates exit status', {
  skip: process.platform !== 'win32',
}, (t) => {
  const { homeDir, configDir } = fixture(t);
  const powershell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const run = (script) => spawnSync(powershell, [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], {
    cwd: homeDir,
    env: {
      ...process.env, USERPROFILE: homeDir, HOME: homeDir,
      SETUP_WRAPPER: join(repoDir, 'setup.ps1'), SETUP_TEST_CONFIG: configDir + '\\',
    },
    encoding: 'utf8',
  });

  const success = run('& $env:SETUP_WRAPPER --config-dir $env:SETUP_TEST_CONFIG; exit $LASTEXITCODE');
  assert.equal(success.status, 0, success.stderr);
  assert.equal(JSON.parse(readFileSync(join(configDir, 'opencode.json'), 'utf8')).default_agent, 'orchestrator');

  const invalid = run('& $env:SETUP_WRAPPER --config-dir; exit $LASTEXITCODE');
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stderr, /--config-dir/);

  const missing = run('$env:Path = ""; & $env:SETUP_WRAPPER; exit $LASTEXITCODE');
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /node.*not found/i);
});

test('install copies the visi Desktop plugin runtime files without src/', (t) => {
  const options = fixture(t);
  const result = install(options);

  assert.deepEqual(result.installedPlugins, ['visi']);
  const pluginDir = join(options.configDir, 'plugins', 'visi');
  for (const rel of ['plugin.toml', 'init.js', 'embed-html.js', join('icons', 'visi.svg')]) {
    assert.ok(existsSync(join(pluginDir, rel)), `expected ${rel} in installed plugin`);
  }
  assert.equal(existsSync(join(pluginDir, 'src')), false);
  const check = spawnSync(process.execPath, ['--check', join(pluginDir, 'init.js')], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  assert.match(readFileSync(join(pluginDir, 'init.js'), 'utf8'), /AddMcpTool\(\{[\s\S]*name:\s*["']express["']/);
});
