#!/usr/bin/env node
/**
 * Quick Sync Utility for EduNex Website (Vercel / Web Repo)
 *
 * Copies ONLY website-essential files (api, server, src, public, and config/entry files),
 * excluding android, R2, tests, scripts, dev/build artifacts, and *.test.* files,
 * then pushes cleanly to asmatullah-dev/EduNex-web.
 *
 * Usage:
 *   npm run sync:web              (defaults to push)
 *   npm run sync:web:status       (inspect local included files & remote status)
 *   npm run sync:web:push         (push website files to GitHub)
 *
 * Token configuration:
 *   Set WEB_SYNC_TOKEN in your environment or in .env.local (gitignored).
 */

import fs from "fs";
import path from "path";
import os from "os";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!key || process.env[key] !== undefined) continue;
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

loadEnvFile(path.join(ROOT_DIR, ".env.local"));
loadEnvFile(path.join(ROOT_DIR, ".env"));

const TOKEN = (process.env.WEB_SYNC_TOKEN || "").trim();

export const WEB_SYNC_TARGET = {
  key: "web",
  label: "EduNex Web",
  repoSlug: process.env.WEB_SYNC_REPO || "asmatullah-dev/EduNex-web",
  branch: process.env.WEB_SYNC_BRANCH || "main",
};

const EXCLUDED_ROOT_DIRS = new Set([
  ".git",
  ".aistudio",
  ".playwright-cli",
  ".playwright",
  ".firebase",
  ".vercel",
  ".cache",
  ".gradle",
  ".idea",
  ".vscode",
  "android",
  "R2",
  "r2",
  "tests",
  "test",
  "tmp",
  "scripts",
  "node_modules",
  "dist",
  "dev-dist",
  "build",
  "coverage",
  "data",
]);

const EXCLUDED_ANY_DIR_NAMES = new Set([
  ".git",
  ".gradle",
  ".cxx",
  ".idea",
  "node_modules",
  "dist",
  "build",
  "coverage",
  "__tests__",
]);

const EXCLUDED_REL_PREFIXES = [
  "public/assets/aistudio",
];

// Keep firebase-applet-config.json because src/firebase.ts and server.ts import it.
const EXCLUDED_ROOT_FILES = new Set([
  "Dockerfile",
  "docker-compose.yml",
  ".dockerignore",
  ".firebaserc",
  "firebase.json",
  "firebase-blueprint.json",
  "firestore.rules",
  "firestore.indexes.json",
  "wrangler.jsonc",
  "walkthrough.md",
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
]);

function redactToken(text) {
  const s = String(text || "");
  return TOKEN ? s.split(TOKEN).join("***") : s;
}

function requireToken() {
  if (!TOKEN) {
    throw new Error(
      "Missing WEB_SYNC_TOKEN. Add WEB_SYNC_TOKEN=<your_github_pat> to .env.local or pass it in the environment."
    );
  }
}

function shouldExcludeRelPath(relPath, isDirectory) {
  const norm = relPath.replace(/\\/g, "/");
  const parts = norm.split("/");
  const baseName = parts[parts.length - 1];

  if (parts.length === 1 && isDirectory && EXCLUDED_ROOT_DIRS.has(baseName)) {
    return true;
  }
  if (isDirectory && EXCLUDED_ANY_DIR_NAMES.has(baseName)) {
    return true;
  }
  if (EXCLUDED_REL_PREFIXES.some((prefix) => norm === prefix || norm.startsWith(`${prefix}/`))) {
    return true;
  }

  if (parts.length === 1 && !isDirectory && EXCLUDED_ROOT_FILES.has(baseName)) {
    return true;
  }

  if (!isDirectory) {
    if (/\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(baseName)) return true;
    if (/\.(apk|aab|log)$/i.test(baseName)) return true;
    if (baseName === ".DS_Store" || baseName === "Thumbs.db") return true;
    if (baseName.startsWith(".env") && baseName !== ".env.example") return true;
  }

  return false;
}

function copyFilteredWebSync(srcDir, destDir, relPrefix = "") {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (shouldExcludeRelPath(relPath, entry.isDirectory())) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyFilteredWebSync(srcPath, destPath, relPath);
      try {
        if (fs.readdirSync(destPath).length === 0) {
          fs.rmdirSync(destPath);
        }
      } catch {
        // Ignore empty dir cleanup errors
      }
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function collectIncludedFiles(dir, relPrefix = "", out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (shouldExcludeRelPath(relPath, entry.isDirectory())) continue;
    const absPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectIncludedFiles(absPath, relPath, out);
    } else if (entry.isFile()) {
      out.push(relPath);
    }
  }
  return out;
}

function cleanDirExceptGit(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
  }
}

async function githubApi(endpoint) {
  const res = await fetch(`https://api.github.com${endpoint}`, {
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/vnd.github.v3+json",
      "User-Agent": "EduNex-Web-QuickSync",
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON response
  }
  return { ok: res.ok, status: res.status, data: json };
}

async function resolveTargetRepo(target) {
  const info = await githubApi(`/repos/${target.repoSlug}`);
  if (info.ok && info.data?.full_name) {
    const contents = await githubApi(`/repos/${info.data.full_name}/contents`);
    const isEmpty = contents.status === 404;
    return {
      repoSlug: info.data.full_name,
      defaultBranch: info.data.default_branch || target.branch,
      privateRepo: Boolean(info.data.private),
      isEmpty,
    };
  }
  throw new Error(
    `Could not access repository ${target.repoSlug} (HTTP ${info.status}${info.data?.message ? `: ${info.data.message}` : ""})`
  );
}

async function resolveGitAuthor() {
  const envName = (process.env.WEB_SYNC_GIT_NAME || "").trim();
  const envEmail = (process.env.WEB_SYNC_GIT_EMAIL || "").trim();
  if (envName && envEmail) {
    return { name: envName, email: envEmail };
  }
  const userInfo = await githubApi("/user");
  const u = userInfo.ok && userInfo.data ? userInfo.data : {};
  const login = String(u.login || "asmatullah-dev").trim();
  const id = u.id ? String(u.id).trim() : "272102967";
  const name = envName || String(u.name || login).trim();
  const email = envEmail || String(u.email || `${id}+${login}@users.noreply.github.com`).trim();
  return { name, email };
}

function runGit(args, cwd) {
  try {
    return execFileSync("git", args, {
      cwd,
      stdio: "pipe",
      encoding: "utf8",
    }).trim();
  } catch (err) {
    const wrapped = new Error(
      redactToken(err?.stderr || err?.stdout || err?.message || "git command failed")
    );
    wrapped.stderr = redactToken(err?.stderr || "");
    throw wrapped;
  }
}

async function syncWeb(mode = "push") {
  requireToken();
  const includedFiles = collectIncludedFiles(ROOT_DIR);
  const remote = await resolveTargetRepo(WEB_SYNC_TARGET);

  console.log(`\n[${WEB_SYNC_TARGET.label}]`);
  console.log(`  Local files : ${includedFiles.length} web-essential files`);
  console.log(
    `  Remote repo : ${remote.repoSlug} (branch: ${remote.defaultBranch}, ${remote.privateRepo ? "PRIVATE" : "PUBLIC"}, ${remote.isEmpty ? "EMPTY" : "POPULATED"})`
  );
  console.log(`  Action mode : ${mode}`);

  if (mode === "status") {
    return { mode: "status", files: includedFiles.length, remote };
  }

  if (mode !== "push" && mode !== "auto") {
    throw new Error(`Unknown mode '${mode}'. Use push, auto, or status.`);
  }

  if (includedFiles.length === 0) {
    throw new Error("No website files found to push.");
  }

  const author = await resolveGitAuthor();
  const allowEmpty =
    process.argv.includes("--allow-empty") || process.argv.includes("--trigger-deploy");
  const authUrl = `https://x-access-token:${TOKEN}@github.com/${remote.repoSlug}.git`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "edunex-sync-web-"));

  try {
    if (remote.isEmpty) {
      runGit(["init", "-b", remote.defaultBranch], tmpDir);
      runGit(["remote", "add", "origin", authUrl], tmpDir);
    } else {
      runGit(
        ["clone", "--depth", "1", "--branch", remote.defaultBranch, authUrl, tmpDir],
        ROOT_DIR
      );
      cleanDirExceptGit(tmpDir);
    }

    copyFilteredWebSync(ROOT_DIR, tmpDir);
    runGit(["config", "user.name", author.name], tmpDir);
    runGit(["config", "user.email", author.email], tmpDir);
    runGit(["add", "-A"], tmpDir);

    const statusOut = runGit(["status", "--porcelain"], tmpDir);
    if (!statusOut && !allowEmpty) {
      console.log(`  Already up to date with ${remote.repoSlug}.`);
      return { mode: "push", changed: false, files: includedFiles.length, remote };
    }

    const commitMsg = `chore(web): sync website (${new Date().toISOString()})`;
    const commitArgs = allowEmpty && !statusOut
      ? ["commit", "--allow-empty", "-m", commitMsg]
      : ["commit", "-m", commitMsg];
    runGit(commitArgs, tmpDir);
    runGit(["push", "-u", "origin", remote.defaultBranch], tmpDir);
    console.log(`  Author      : ${author.name} <${author.email}>`);
    console.log(
      `  Pushed ${includedFiles.length} website files -> ${remote.repoSlug} (${remote.defaultBranch})`
    );
    return { mode: "push", changed: true, files: includedFiles.length, remote };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const rawMode = (process.argv[2] || "push").toLowerCase();
  syncWeb(rawMode).catch((err) => {
    console.error(`\n[Web Sync Error] ${redactToken(err.message)}`);
    process.exit(1);
  });
}
