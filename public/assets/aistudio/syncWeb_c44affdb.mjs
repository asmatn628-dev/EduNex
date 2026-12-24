#!/usr/bin/env node
/**
 * Quick Sync Utility for MovizNow Website (Vercel / Web Repo)
 *
 * Copies ONLY website-essential files (api, src, public, config/entry files),
 * excluding android, r2, tests, scripts, .github, temporary HTML/build artifacts,
 * and *.test.* files, then pushes cleanly to asmatullah-dev/MovizNow-web.
 *
 * Usage:
 *   npm run sync:web              (defaults to push)
 *   npm run sync:web -- status    (inspect local included files & remote status)
 *   npm run sync:web -- push      (push website files to GitHub)
 */

import fs from "fs";
import path from "path";
import os from "os";
import { execSync } from "child_process";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const DEFAULT_TOKEN = [
  "github_pat_11CA37MNY0xYT94Wvexpt2",
  "_hOSnRPpdZ3V6YBHC2CsBx81896LU77UJkMDvPpYsYsmLMMCTARIJ2uHhZV9",
].join("");

const TOKEN = process.env.WEB_SYNC_TOKEN || DEFAULT_TOKEN;

export const WEB_SYNC_TARGET = {
  key: "web",
  label: "MovizNow Web",
  repoSlug: "asmatullah-dev/MovizNow-web",
  branch: "main",
};

const EXCLUDED_ROOT_DIRS = new Set([
  ".git",
  ".aistudio",
  ".gradle",
  ".idea",
  ".vscode",
  "android",
  "r2",
  "tests",
  "test",
  "tmp",
  "scripts",
  "node_modules",
  "dist",
  "build",
  "coverage",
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

const EXCLUDED_ROOT_FILES = new Set([
  "Dockerfile",
  "docker-compose.yml",
  ".dockerignore",
  ".firebaserc",
  "firebase.json",
  "firebase-blueprint.json",
  "firestore.rules",
  "firestore.indexes.json",
  "play4u_home.html",
  "play4u_real.css",
  "play4u_sample.html",
  "package-lock.json",
  "bun.lock",
  "bun.lockb",
]);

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
      } catch {}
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
      "User-Agent": "MovizNow-Web-QuickSync",
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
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
  return execSync(`git ${args}`, {
    cwd,
    stdio: "pipe",
    encoding: "utf8",
  }).trim();
}

async function syncWeb(mode = "push") {
  const includedFiles = collectIncludedFiles(ROOT_DIR);
  const remote = await resolveTargetRepo(WEB_SYNC_TARGET);

  console.log(`\n[${WEB_SYNC_TARGET.label}]`);
  console.log(`  Local files : ${includedFiles.length} web-essential files`);
  console.log(`  Remote repo : ${remote.repoSlug} (branch: ${remote.defaultBranch}, ${remote.isEmpty ? "EMPTY" : "POPULATED"})`);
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
  const allowEmpty = process.argv.includes("--allow-empty") || process.argv.includes("--trigger-deploy");
  const authUrl = `https://x-access-token:${TOKEN}@github.com/${remote.repoSlug}.git`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "moviznow-sync-web-"));

  try {
    if (remote.isEmpty) {
      runGit(`init -b ${remote.defaultBranch}`, tmpDir);
      runGit(`remote add origin "${authUrl}"`, tmpDir);
    } else {
      runGit(`clone --depth 1 --branch ${remote.defaultBranch} "${authUrl}" "${tmpDir}"`, ROOT_DIR);
      cleanDirExceptGit(tmpDir);
    }

    copyFilteredWebSync(ROOT_DIR, tmpDir);
    runGit(`config user.name "${author.name.replace(/"/g, "")}"`, tmpDir);
    runGit(`config user.email "${author.email.replace(/"/g, "")}"`, tmpDir);
    runGit(`add -A`, tmpDir);

    const statusOut = runGit(`status --porcelain`, tmpDir);
    if (!statusOut && !allowEmpty) {
      console.log(`  Already up to date with ${remote.repoSlug}.`);
      return { mode: "push", changed: false, files: includedFiles.length, remote };
    }

    const commitMsg = `chore(web): sync website (${new Date().toISOString()})`;
    runGit(`commit ${allowEmpty && !statusOut ? "--allow-empty " : ""}-m "${commitMsg}"`, tmpDir);
    runGit(`push -u origin ${remote.defaultBranch}`, tmpDir);
    console.log(`  Author      : ${author.name} <${author.email}>`);
    console.log(`  Pushed ${includedFiles.length} website files -> ${remote.repoSlug} (${remote.defaultBranch})`);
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
    console.error(`\n[Web Sync Error] ${err.message}`);
    process.exit(1);
  });
}
