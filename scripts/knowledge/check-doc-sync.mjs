import { execFileSync } from 'node:child_process';

const ROOT_DIR = process.cwd();
const ZERO_SHA = '0000000000000000000000000000000000000000';

const RULES = [
  {
    name: 'Public API Entrypoints',
    match: (file) =>
      file === 'src/index.ts' ||
      file === 'src/promise.ts' ||
      file === 'src/vite.ts' ||
      file === 'src/json.ts' ||
      file === 'src/cli.ts' ||
      file === 'src/modules/cli.ts' ||
      file === 'src/modules/config.ts',
    required: [
      'README.md',
      'README.ja.md',
      '.ai/api-contract.md',
      '.ai/invariants.md',
    ],
    recommended: ['.docs/USAGE_GUIDE.md'],
    checkIfSpecChanged: [],
  },
  {
    name: 'Package Manifest (exports / engines / dependencies)',
    match: (file) => file === 'package.json',
    required: [],
    recommended: [
      'README.md',
      'README.ja.md',
      '.ai/api-contract.md',
      '.ai/invariants.md',
    ],
    checkIfSpecChanged: [],
  },
  {
    name: 'Core Type Generator',
    match: (file) =>
      file === 'src/modules/generate.ts' ||
      file === 'src/modules/diagnostics.ts' ||
      file === '.bin/typedef/clientside.d.ts' ||
      file === '.bin/generate.ts',
    required: [],
    recommended: ['.ai/architecture.md', '.ai/api-contract.md'],
    checkIfSpecChanged: [],
  },
  {
    name: 'Build / Type / Lint / Test Config',
    match: (file) =>
      file === 'build.config.ts' ||
      file === 'tsdown.config.ts' ||
      file === 'tsconfig.json' ||
      file === 'biome.json' ||
      file === 'vitest.config.ts',
    required: ['.ai/invariants.md', '.ai/pitfalls/packaging-and-types.md'],
    recommended: [],
    checkIfSpecChanged: [],
  },
  {
    name: 'Tests',
    match: (file) => file.startsWith('tests/') || file.endsWith('.test.ts'),
    required: [],
    recommended: [],
    checkIfSpecChanged: ['.ai/testing.md'],
  },
  {
    name: 'CI / Release Workflows',
    match: (file) =>
      file.startsWith('.github/workflows/') &&
      (file.endsWith('.yml') || file.endsWith('.yaml')),
    required: ['.ai/pitfalls/workflow-ci.md'],
    recommended: [],
    checkIfSpecChanged: [],
  },
];

function parseArgs(argv) {
  let base = null;
  let ci = false;
  let strict = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--ci') {
      ci = true;
    } else if (arg === '--strict') {
      strict = true;
    } else if (arg === '--base' && i + 1 < argv.length) {
      base = argv[i + 1];
      i++;
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
    }
  }
  return { base, ci, strict };
}

function runGit(args, { allowFailure = true } = {}) {
  try {
    return execFileSync('git', args, {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\r?\n$/, '');
  } catch (err) {
    if (!allowFailure) {
      throw err;
    }
    return null;
  }
}

function resolveBaseRef(explicitBase, ci) {
  if (
    explicitBase != null &&
    explicitBase !== '' &&
    explicitBase !== ZERO_SHA
  ) {
    const verified = runGit(['rev-parse', '--verify', '--quiet', explicitBase]);
    if (verified != null && verified !== '') {
      return explicitBase;
    }
    if (ci) {
      throw new Error(
        `Unable to resolve explicit --base ref "${explicitBase}" in CI mode.`,
      );
    }
  }
  for (const candidate of ['origin/main', 'main', 'HEAD~1']) {
    const verified = runGit(['rev-parse', '--verify', '--quiet', candidate]);
    if (verified != null && verified !== '') {
      return candidate;
    }
  }
  if (ci) {
    throw new Error('Unable to resolve any base ref for git diff in CI mode.');
  }
  return null;
}

function collectChangedFiles(base, ci) {
  const changed = new Set();
  const resolvedBase = resolveBaseRef(base, ci);

  if (resolvedBase != null) {
    const diffOut = runGit(
      ['diff', '--name-only', '--no-renames', `${resolvedBase}...HEAD`],
      { allowFailure: !ci },
    );
    if (diffOut != null && diffOut !== '') {
      for (const line of diffOut.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed !== '') {
          changed.add(trimmed.replace(/\\/g, '/'));
        }
      }
    }
  }

  if (!ci) {
    const statusOut = runGit([
      'status',
      '--porcelain',
      '--untracked-files=all',
    ]);
    if (statusOut != null && statusOut !== '') {
      for (const line of statusOut.split(/\r?\n/)) {
        if (line.length < 4) {
          continue;
        }
        let filePath = line.slice(3).trim();
        if (filePath.includes(' -> ')) {
          filePath = filePath.split(' -> ').pop().trim();
        }
        if (filePath.startsWith('"') && filePath.endsWith('"')) {
          filePath = filePath.slice(1, -1);
        }
        if (filePath !== '') {
          changed.add(filePath.replace(/\\/g, '/'));
        }
      }
    }
  }

  return { changed, resolvedBase };
}

function main() {
  const { base, ci, strict } = parseArgs(process.argv.slice(2));
  let changed;
  let resolvedBase;
  try {
    ({ changed, resolvedBase } = collectChangedFiles(base, ci));
  } catch (err) {
    console.error(
      `[check:doc-sync] FAILED: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exit(1);
  }

  if (changed.size === 0) {
    console.log(
      `[check:doc-sync] OK (no changed files detected; base=${resolvedBase ?? 'none'}).`,
    );
    return;
  }

  const missingRequired = [];
  const missingRecommended = [];
  const checkIfSpecChanged = [];

  for (const rule of RULES) {
    const triggeredBy = [...changed].filter((f) => rule.match(f));
    if (triggeredBy.length === 0) {
      continue;
    }

    const reqMissing = rule.required.filter((doc) => !changed.has(doc));
    if (reqMissing.length > 0) {
      missingRequired.push({
        rule: rule.name,
        triggeredBy,
        docs: reqMissing,
      });
    }

    const recMissing = rule.recommended.filter((doc) => !changed.has(doc));
    if (recMissing.length > 0) {
      missingRecommended.push({
        rule: rule.name,
        triggeredBy,
        docs: recMissing,
      });
    }

    const specMissing = rule.checkIfSpecChanged.filter(
      (doc) => !changed.has(doc),
    );
    if (specMissing.length > 0) {
      checkIfSpecChanged.push({
        rule: rule.name,
        triggeredBy,
        docs: specMissing,
      });
    }
  }

  console.log(
    `[check:doc-sync] Checked ${changed.size} changed file(s) (base=${resolvedBase ?? 'none'}, mode=${ci ? 'ci' : 'local'}).`,
  );

  for (const item of missingRecommended) {
    console.log(
      `  [RECOMMENDED] ${item.rule} (${item.triggeredBy.join(', ')}) -> consider updating: ${item.docs.join(', ')}`,
    );
  }
  for (const item of checkIfSpecChanged) {
    console.log(
      `  [CHECK_IF_SPEC_CHANGED] ${item.rule} (${item.triggeredBy.join(', ')}) -> review: ${item.docs.join(', ')}`,
    );
  }

  if (missingRequired.length > 0) {
    for (const item of missingRequired) {
      console.error(
        `  [REQUIRED] ${item.rule} (${item.triggeredBy.join(', ')}) -> missing sync: ${item.docs.join(', ')}`,
      );
    }
    if (ci || strict) {
      console.error(
        '[check:doc-sync] FAILED: required documentation sync is missing.',
      );
      process.exit(1);
    }
    console.warn(
      '[check:doc-sync] WARNING: required docs not updated yet (run with --ci or --strict to fail).',
    );
    return;
  }

  console.log('[check:doc-sync] OK (all required docs are synced).');
}

main();
