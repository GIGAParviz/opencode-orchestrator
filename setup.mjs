import {
  constants, copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const requiredPlugins = [
  'superpowers@git+https://github.com/obra/superpowers.git',
  '@dietrichgebert/ponytail',
];
const externalInstructions = {
  'ui-ux-pro-max': 'run `npx ui-ux-pro-max-cli init --ai claude --global`.',
  graphify: 'run `pipx install graphifyy`, then `graphify install` (https://github.com/Graphify-Labs/graphify).',
};

export function stripJsonc(text) {
  return text.replace(/^\uFEFF/, '')
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (token) => token[0] === '"' ? token : ' ')
    // A leading or doubled comma is invalid, not a trailing comma.
    .replace(/"(?:\\.|[^"\\])*"|(?<![{\[,]\s*),(?=\s*[}\]])/g, (token) => token === ',' ? '' : token);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeObjects(existing, template) {
  return {
    ...existing,
    ...Object.fromEntries(Object.entries(template).map(([key, value]) => [
      key,
      Object.hasOwn(existing, key) && isObject(existing[key]) && isObject(value)
        ? mergeObjects(existing[key], value)
        : value,
    ])),
  };
}

function mergeAgents(existing, template) {
  const merged = mergeObjects(existing, template);
  for (const [name, agent] of Object.entries(template)) {
    const previous = Object.hasOwn(existing, name) ? existing[name]?.permissions : undefined;
    if (!Array.isArray(previous) || !Array.isArray(agent?.permissions)) continue;

    const rules = new Map();
    for (const rule of [...previous, ...agent.permissions]) {
      const key = JSON.stringify([rule.action, rule.resource, rule.effect]);
      // Keep the last occurrence so template rules retain their precedence.
      rules.delete(key);
      rules.set(key, rule);
    }
    merged[name].permissions = [...rules.values()];
  }
  return merged;
}

function pluginEntries(config) {
  return [...(config.plugin ?? []), ...(config.plugins ?? [])];
}

function appendMissingPlugins(existing, additions) {
  const specifier = (entry) => Array.isArray(entry) ? entry[0] : isObject(entry) ? entry.package : entry;
  const seen = new Set(existing.map(specifier));
  const plugins = [...existing];
  for (const entry of additions) {
    const name = specifier(entry);
    if (seen.has(name)) continue;
    plugins.push(entry);
    seen.add(name);
  }
  return plugins;
}

const legacyPermissionActions = {
  write: 'edit',
  patch: 'edit',
  apply_patch: 'edit',
  task: 'subagent',
  bash: 'shell',
  experimental_image_generate: 'generate_image',
  experimental_video_generate: 'generate_video',
};

function normalizeLegacyPermission(permission) {
  if (Array.isArray(permission)) return permission;
  if (typeof permission === 'string') return [{ action: '*', resource: '*', effect: permission }];
  if (!isObject(permission)) return null;
  const rules = [];
  for (const [key, value] of Object.entries(permission)) {
    const action = Object.hasOwn(legacyPermissionActions, key) ? legacyPermissionActions[key] : key;
    if (typeof value === 'string') {
      rules.push({ action, resource: '*', effect: value });
    } else if (isObject(value)) {
      for (const [resource, effect] of Object.entries(value)) {
        if (typeof effect !== 'string') return null;
        rules.push({ action, resource, effect });
      }
    } else {
      return null;
    }
  }
  return rules;
}

function normalizePermissions(config) {
  if (!Object.hasOwn(config, 'permission')) return config;
  const rules = normalizeLegacyPermission(config.permission);
  if (!rules) return config;
  const { permission, ...rest } = config;
  return { ...rest, permissions: [...rules, ...(Array.isArray(rest.permissions) ? rest.permissions : [])] };
}

export function mergeConfig(existing, template) {
  const merged = { ...normalizePermissions(existing) };
  for (const key of ['$schema', 'default_agent', 'model']) {
    if (Object.hasOwn(template, key)) merged[key] = template[key];
  }
  if (template.providers) merged.providers = mergeObjects(existing.providers ?? {}, template.providers);
  if (template.agents) merged.agents = mergeAgents(existing.agents ?? {}, template.agents);
  const plugins = appendMissingPlugins(pluginEntries(existing), [...pluginEntries(template), ...requiredPlugins]);
  if (Array.isArray(existing.plugins) || Array.isArray(template.plugins)) {
    delete merged.plugin;
    merged.plugins = plugins.map((entry) => Array.isArray(entry) ? { package: entry[0], options: entry[1] } : entry);
  } else {
    merged.plugin = plugins;
  }
  return merged;
}

function normalizeReservedMcpServers(mcp) {
  const normalized = { ...mcp };
  const legacy = {};
  // OpenCode also accepts direct legacy servers under these normally reserved keys.
  for (const name of ['servers', 'timeout']) {
    const entry = mcp[name];
    if (entry?.type !== 'local' && entry?.type !== 'remote') continue;
    const { enabled, ...server } = entry;
    if (typeof enabled === 'boolean') server.disabled = !enabled;
    if (typeof server.timeout === 'number') {
      const timeout = server.timeout;
      server.timeout = { startup: timeout, catalog: timeout, execution: timeout };
    }
    if (isObject(server.oauth)) {
      server.oauth = { ...server.oauth };
      for (const [from, to] of [
        ['clientId', 'client_id'], ['clientSecret', 'client_secret'],
        ['callbackPort', 'callback_port'], ['redirectUri', 'redirect_uri'],
      ]) {
        if (Object.hasOwn(server.oauth, from)) {
          server.oauth[to] = server.oauth[from];
          delete server.oauth[from];
        }
      }
    }
    legacy[name] = server;
    delete normalized[name];
  }
  if (Object.keys(legacy).length) normalized.servers = { ...legacy, ...normalized.servers };
  return normalized;
}

function isLegacyMcpStub(entry) {
  return isObject(entry) && typeof entry.enabled === 'boolean' && !Object.hasOwn(entry, 'type');
}

function stripLegacyMcpStubs(mcp) {
  return Object.fromEntries(Object.entries(mcp).filter(([, entry]) => !isLegacyMcpStub(entry)));
}

function mergeMcp(existing, overlay) {
  // OpenCode ignores enabled-only legacy MCP stubs; drop them before extracting reserved keys.
  existing = normalizeReservedMcpServers(stripLegacyMcpStubs(existing));
  overlay = normalizeReservedMcpServers(stripLegacyMcpStubs(overlay));
  const { servers, timeout, ...legacy } = overlay;
  const merged = { ...existing, ...legacy };
  const previousServers = isObject(existing.servers) ? { ...existing.servers } : {};
  // Overrides replace whole servers, even when a name moves between layouts.
  for (const name of Object.keys(legacy)) delete previousServers[name];
  if (Object.hasOwn(overlay, 'servers')) {
    merged.servers = isObject(servers) ? { ...previousServers, ...servers } : servers;
  } else if (isObject(existing.servers)) {
    merged.servers = previousServers;
  }
  if (isObject(merged.servers)) {
    for (const name of Object.keys(merged.servers)) {
      if (name !== 'servers' && name !== 'timeout') delete merged[name];
    }
  }
  if (Object.hasOwn(overlay, 'timeout')) {
    merged.timeout = isObject(existing.timeout) && isObject(timeout) ? mergeObjects(existing.timeout, timeout) : timeout;
  }
  return merged;
}

function mergeUserConfigs(json, jsonc) {
  json = normalizePermissions(json);
  jsonc = normalizePermissions(jsonc);
  const { mcp, ...overlay } = jsonc;
  const merged = mergeObjects(json, overlay);
  if (isObject(json.mcp) && isObject(mcp)) {
    merged.mcp = mergeMcp(json.mcp, mcp);
  } else if (Object.hasOwn(jsonc, 'mcp')) merged.mcp = mcp;
  if (json.agents && jsonc.agents) merged.agents = mergeAgents(json.agents, jsonc.agents);
  if (Array.isArray(json.permissions) && Array.isArray(jsonc.permissions)) {
    merged.permissions = [...json.permissions, ...jsonc.permissions];
  }
  if (Array.isArray(json.plugins) || Array.isArray(jsonc.plugins)) {
    merged.plugins = [...pluginEntries(json), ...pluginEntries(jsonc)];
    delete merged.plugin;
  } else if (json.plugin && jsonc.plugin) {
    merged.plugin = [...json.plugin, ...jsonc.plugin];
  }
  return merged;
}

function readConfig(path) {
  const text = readFileSync(path, 'utf8');
  try {
    const config = JSON.parse(stripJsonc(text));
    if (!isObject(config)) throw new Error('expected a JSON object');
    for (const key of ['providers', 'agents']) {
      if (Object.hasOwn(config, key) && !isObject(config[key])) throw new Error(`expected "${key}" to be an object`);
    }
    for (const key of ['plugin', 'plugins']) {
      if (Object.hasOwn(config, key) && !Array.isArray(config[key])) throw new Error(`expected "${key}" to be an array`);
    }
    return config;
  } catch (error) {
    throw new Error(`Invalid config at ${path}: ${error.message}`, { cause: error });
  }
}

function writeConfig(path, config) {
  const temporaryDir = mkdtempSync(join(dirname(path), '.opencode-setup-'));
  try {
    const temporaryPath = join(temporaryDir, 'opencode.json');
    writeFileSync(temporaryPath, JSON.stringify(config, null, 2) + '\n', {
      mode: statSync(path, { throwIfNoEntry: false })?.mode ?? 0o600,
    });
    renameSync(temporaryPath, path);
  } finally {
    rmSync(temporaryDir, { recursive: true, force: true });
  }
}

function realpathForCreate(path) {
  const absolute = resolve(path);
  const parent = dirname(absolute);
  if (parent === absolute || lstatSync(absolute, { throwIfNoEntry: false })) return realpathSync(absolute);
  return join(realpathForCreate(parent), basename(absolute));
}

function contains(parent, path) {
  const difference = relative(parent, path);
  return !isAbsolute(difference) && difference !== '..' && !difference.startsWith(`..${sep}`);
}

function replaceSkill(source, destination, filter) {
  const stage = mkdtempSync(join(dirname(destination), '.opencode-setup-'));
  const copy = join(stage, 'new');
  const previous = join(stage, 'previous');
  let restoreNeeded = false;
  try {
    cpSync(source, copy, { recursive: true, filter });
    if (lstatSync(destination, { throwIfNoEntry: false })) {
      renameSync(destination, previous);
      restoreNeeded = true;
    }
    renameSync(copy, destination);
    restoreNeeded = false;
  } catch (error) {
    if (restoreNeeded) {
      try {
        renameSync(previous, destination);
        restoreNeeded = false;
      } catch (restoreError) {
        throw new Error(`Could not restore ${destination}; the previous directory is at ${previous}`, {
          cause: new AggregateError([error, restoreError]),
        });
      }
    }
    throw error;
  } finally {
    if (!restoreNeeded) rmSync(stage, { recursive: true, force: true });
  }
}

function jsoncBackupPath(path) {
  let backup = `${path}.bak`;
  for (let suffix = 1; lstatSync(backup, { throwIfNoEntry: false }); suffix++) {
    backup = `${path}.bak.${suffix}`;
  }
  return backup;
}

function hasSkillFile(path) {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile();
  } catch (error) {
    if (error.code !== 'ENOTDIR') throw error;
    return false;
  }
}

export function install({ repoDir, configDir, homeDir = homedir(), installExternal = false }) {
  const templateDir = join(repoDir, '.opencode');
  const sourceSkills = realpathSync(join(templateDir, 'skills'));
  const skillsDir = join(configDir, 'skills');
  const pluginsSourcePath = join(repoDir, 'plugins');
  const sourcePlugins = lstatSync(pluginsSourcePath, { throwIfNoEntry: false })
    ? realpathSync(pluginsSourcePath)
    : undefined;
  const pluginsDir = join(configDir, 'plugins');
  for (const path of [configDir, skillsDir]) {
    const target = realpathForCreate(path);
    if (contains(sourceSkills, target) || contains(target, sourceSkills)) {
      throw new Error(`Installer paths overlap: ${target} and bundled skills ${sourceSkills}`);
    }
  }
  if (sourcePlugins) {
    for (const path of [configDir, pluginsDir]) {
      const target = realpathForCreate(path);
      if (contains(sourcePlugins, target) || contains(target, sourcePlugins)) {
        throw new Error(`Installer paths overlap: ${target} and bundled plugins ${sourcePlugins}`);
      }
    }
  }

  const template = readConfig(join(templateDir, 'opencode.jsonc'));
  const configPath = join(configDir, 'opencode.json');
  const jsoncPath = join(configDir, 'opencode.jsonc');
  const hasJson = lstatSync(configPath, { throwIfNoEntry: false });
  const hasJsonc = lstatSync(jsoncPath, { throwIfNoEntry: false });
  const json = hasJson ? readConfig(configPath) : {};
  let jsonc;
  if (hasJsonc) {
    try {
      jsonc = readConfig(jsoncPath);
    } catch (error) {
      if (!hasJson || !(error.cause instanceof SyntaxError)) throw error;
      console.warn(`Ignoring malformed ${jsoncPath}; left unchanged. Fix it before starting OpenCode.`);
    }
  }
  const config = mergeConfig(jsonc ? mergeUserConfigs(json, jsonc) : json, template);
  const jsonTarget = hasJson ? realpathSync(configPath) : configPath;
  const sharedTarget = hasJson && jsonc && relative(jsonTarget, realpathSync(jsoncPath)) === '';
  const backupPath = jsonc ? jsoncBackupPath(jsoncPath) : undefined;

  const installedSkills = readdirSync(sourceSkills, { withFileTypes: true })
    .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  mkdirSync(skillsDir, { recursive: true });
  for (const name of installedSkills) {
    replaceSkill(join(sourceSkills, name), join(skillsDir, name));
  }

  const installedPlugins = sourcePlugins
    ? readdirSync(sourcePlugins, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && hasSkillFile(join(sourcePlugins, entry.name, 'plugin.toml')))
      .map((entry) => entry.name)
      .sort()
    : [];
  if (installedPlugins.length) {
    mkdirSync(pluginsDir, { recursive: true });
    for (const name of installedPlugins) {
      const pluginRoot = join(sourcePlugins, name);
      replaceSkill(pluginRoot, join(pluginsDir, name), (src) => {
        const rel = relative(pluginRoot, src);
        const top = rel.split(sep)[0];
        return top !== 'src' && top !== 'node_modules';
      });
    }
  }

  // Snapshot a legacy alias before writing the target it points to.
  const snapshot = sharedTarget && hasJsonc.isSymbolicLink();
  if (snapshot) copyFileSync(jsoncPath, backupPath, constants.COPYFILE_EXCL);
  writeConfig(sharedTarget ? configPath : jsonTarget, config);
  if (snapshot) unlinkSync(jsoncPath);
  else if (backupPath) renameSync(jsoncPath, backupPath);

  const searchDirs = [skillsDir, join(homeDir, '.claude', 'skills'), join(homeDir, '.agents', 'skills')];
  const missingExternalSkills = Object.keys(externalInstructions).filter((name) =>
    !searchDirs.some((path) => hasSkillFile(join(path, name, 'SKILL.md'))),
  );
  if (installExternal) {
    for (const name of missingExternalSkills) console.log(`Install ${name}: ${externalInstructions[name]}`);
  }
  return { configPath, installedSkills, installedPlugins, missingExternalSkills };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({
      options: { 'config-dir': { type: 'string' }, 'install-external': { type: 'boolean' } },
    });
    if (values['config-dir'] === '') throw new Error('--config-dir requires a path');
    const homeDir = homedir();
    const { configPath, installedSkills, installedPlugins, missingExternalSkills } = install({
      repoDir: fileURLToPath(new URL('.', import.meta.url)),
      configDir: resolve(values['config-dir'] ?? join(homeDir, '.config', 'opencode')),
      homeDir,
      installExternal: values['install-external'],
    });
    console.log(`Merged OpenCode config: ${configPath}`);
    console.log(`Bundled skills installed: ${installedSkills.join(', ') || 'none'}`);
    if (installedPlugins.length) {
      console.log(`Desktop plugins installed: ${installedPlugins.join(', ')}`);
    }
    if (missingExternalSkills.length) {
      console.log(`Missing recommended external skills: ${missingExternalSkills.join(', ')}.`);
      if (!values['install-external']) console.log('Use --install-external for installation instructions.');
    }
  } catch (error) {
    console.error(`Setup failed: ${error.message}`);
    process.exitCode = 1;
  }
}
