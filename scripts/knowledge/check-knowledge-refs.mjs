import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const AGENTS_MAX_LINES = 100;
const AI_DOC_MAX_LINES = 200;

const ROOT_ENTRY_FILES = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md'];
const SCAN_DIRS = ['.ai', '.agents/skills', '.agent/skills'];

const ROOT_PATH_PREFIXES = [
  'src/',
  'tests/',
  'scripts/',
  '.bin/',
  '.docs/',
  '.ai/',
  '.github/',
  '.agents/',
  '.agent/',
  'playground/',
  'types/',
];

const ROOT_KNOWN_FILES = new Set([
  'AGENTS.md',
  'README.md',
  'README.ja.md',
  'LICENSE',
  'package.json',
  'build.config.ts',
  'tsconfig.json',
  'biome.json',
  'vitest.config.ts',
  'pnpm-workspace.yaml',
  'pnpm-lock.yaml',
]);

const ignoreCache = new Map();

function getGitIgnoredSet(paths) {
  const uncached = paths.filter((p) => !ignoreCache.has(p));
  if (uncached.length > 0) {
    let stdout = '';
    try {
      stdout = execFileSync('git', ['check-ignore', '--stdin'], {
        cwd: ROOT_DIR,
        input: `${uncached.join('\n')}\n`,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
      });
    } catch (err) {
      stdout = typeof err?.stdout === 'string' ? err.stdout : '';
    }
    const ignored = new Set(
      stdout
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/\\/g, '/'))
        .filter((line) => line !== ''),
    );
    for (const p of uncached) {
      ignoreCache.set(p, ignored.has(p));
    }
  }
  const result = new Set();
  for (const p of paths) {
    if (ignoreCache.get(p) === true) {
      result.add(p);
    }
  }
  return result;
}

function isGitIgnored(relPath) {
  return getGitIgnoredSet([relPath]).has(relPath);
}

function collectMarkdownFiles(dirRel) {
  const fullDir = path.resolve(ROOT_DIR, dirRel);
  if (!fs.existsSync(fullDir)) {
    return [];
  }
  const results = [];
  const entries = fs.readdirSync(fullDir, { withFileTypes: true });
  for (const entry of entries) {
    const childRel = path.posix.join(dirRel, entry.name);
    if (isGitIgnored(childRel)) {
      continue;
    }
    if (entry.isDirectory()) {
      results.push(...collectMarkdownFiles(childRel));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(childRel);
    }
  }
  return results;
}

function stripFencedCodeBlocks(lines) {
  const filtered = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      filtered.push({ lineNo: i + 1, text: '' });
      continue;
    }
    filtered.push({ lineNo: i + 1, text: inFence ? '' : line });
  }
  return filtered;
}

function shouldSkipPathToken(token) {
  if (
    token.includes('*') ||
    token.includes('<') ||
    token.includes('>') ||
    token.includes('{') ||
    token.includes('}') ||
    token.includes('...') ||
    token.includes('xxx') ||
    token.includes('$')
  ) {
    return true;
  }
  return false;
}

function isRootRelativeCandidate(token) {
  if (ROOT_KNOWN_FILES.has(token)) {
    return true;
  }
  for (const prefix of ROOT_PATH_PREFIXES) {
    if (token.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function main() {
  const targetFiles = [];
  for (const file of ROOT_ENTRY_FILES) {
    const full = path.resolve(ROOT_DIR, file);
    if (fs.existsSync(full) && !isGitIgnored(file)) {
      targetFiles.push(file);
    }
  }
  for (const dir of SCAN_DIRS) {
    targetFiles.push(...collectMarkdownFiles(dir));
  }

  const errors = [];
  const pendingBacktickChecks = [];

  for (const relFile of targetFiles) {
    const absFile = path.resolve(ROOT_DIR, relFile);
    const content = fs.readFileSync(absFile, 'utf8');
    const lines = content.split(/\r?\n/);
    const lineCount =
      lines.length > 0 && lines[lines.length - 1] === ''
        ? lines.length - 1
        : lines.length;

    // 1. Line count limits
    if (relFile === 'AGENTS.md' && lineCount > AGENTS_MAX_LINES) {
      errors.push(
        `${relFile}: ${lineCount} lines exceeds limit of ${AGENTS_MAX_LINES} lines`,
      );
    }
    if (relFile.startsWith('.ai/') && lineCount > AI_DOC_MAX_LINES) {
      errors.push(
        `${relFile}: ${lineCount} lines exceeds limit of ${AI_DOC_MAX_LINES} lines`,
      );
    }

    const stripped = stripFencedCodeBlocks(lines);

    for (const { lineNo, text } of stripped) {
      // 2. Disallow file:/// absolute links (skip intentional prose rule mentions inside backticks)
      const withoutBackticks = text.replace(/`[^`]*`/g, '');
      if (withoutBackticks.includes('file:///')) {
        errors.push(
          `${relFile}:${lineNo}: contains forbidden absolute file:/// link`,
        );
      }

      // 3. Relative Markdown links: [label](./path) or [label](../path)
      const mdLinkRegex = /\[[^\]]*\]\(([^)]+)\)/g;
      for (const match of text.matchAll(mdLinkRegex)) {
        const rawTarget = match[1].trim();
        if (
          rawTarget.startsWith('http://') ||
          rawTarget.startsWith('https://') ||
          rawTarget.startsWith('mailto:') ||
          rawTarget.startsWith('#')
        ) {
          continue;
        }
        if (rawTarget.startsWith('file:///')) {
          errors.push(
            `${relFile}:${lineNo}: forbidden file:/// link target "${rawTarget}"`,
          );
          continue;
        }
        const targetPath = rawTarget.split('#')[0];
        if (targetPath === '' || shouldSkipPathToken(targetPath)) {
          continue;
        }
        const resolved = path.resolve(path.dirname(absFile), targetPath);
        if (!fs.existsSync(resolved)) {
          errors.push(
            `${relFile}:${lineNo}: broken relative link "${rawTarget}"`,
          );
        }
      }

      // 4. Backticked root-relative paths (batched git check-ignore)
      const codeSpanRegex = /`([^`\n]+)`/g;
      for (const match of text.matchAll(codeSpanRegex)) {
        const raw = match[1].trim();
        if (raw.includes(' ') || shouldSkipPathToken(raw)) {
          continue;
        }
        const normalized = raw.replace(/^\.\//, '');
        if (!isRootRelativeCandidate(normalized)) {
          continue;
        }
        const candidateRel = normalized.replace(/\/$/, '');
        pendingBacktickChecks.push({ relFile, lineNo, raw, candidateRel });
      }
    }
  }

  const ignoredCandidates = getGitIgnoredSet([
    ...new Set(pendingBacktickChecks.map((item) => item.candidateRel)),
  ]);
  for (const { relFile, lineNo, raw, candidateRel } of pendingBacktickChecks) {
    if (ignoredCandidates.has(candidateRel)) {
      continue;
    }
    const resolved = path.resolve(ROOT_DIR, candidateRel);
    if (!fs.existsSync(resolved)) {
      errors.push(
        `${relFile}:${lineNo}: referenced path does not exist "${raw}"`,
      );
    }
  }

  if (errors.length > 0) {
    console.error(
      `[check:knowledge] FAILED (${errors.length} issue(s) across ${targetFiles.length} file(s)):`,
    );
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `[check:knowledge] OK (${targetFiles.length} file(s) verified, 0 broken references).`,
  );
}

main();
