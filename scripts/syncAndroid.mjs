#!/usr/bin/env node
/**
 * Quick Sync Utility for the EduNex Android App
 *
 * Usage:
 *   npm run sync:android -- [auto|push|pull|status]
 *   npm run sync:android:status
 *   npm run sync:android:push
 *   npm run sync:android:pull
 *
 * Token configuration:
 *   Set ANDROID_SYNC_TOKEN in your environment or in .env.local (gitignored).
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

const TOKEN = (process.env.ANDROID_SYNC_TOKEN || "").trim();

export const ANDROID_SYNC_TARGETS = {
  android: {
    key: "android",
    label: "EduNex Android App",
    localDir: process.env.ANDROID_SYNC_LOCAL_DIR || "android",
    repoSlug: process.env.ANDROID_SYNC_REPO || "asmatn628-dev/EduNex-Android",
    branch: process.env.ANDROID_SYNC_BRANCH || "main",
  },
};

const EXCLUDED_NAMES = new Set([
  ".git",
  ".gradle",
  ".cxx",
  ".idea",
  "build",
  "local.properties",
  "debug.keystore",
]);

function redactToken(text) {
  const s = String(text || "");
  return TOKEN ? s.split(TOKEN).join("***") : s;
}

function requireToken() {
  if (!TOKEN) {
    throw new Error(
      "Missing ANDROID_SYNC_TOKEN. Add ANDROID_SYNC_TOKEN=<your_github_pat> to .env.local or pass it in the environment."
    );
  }
}

function copyFilteredSync(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (EXCLUDED_NAMES.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyFilteredSync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function cleanDirExceptGit(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
  }
}

function countFiles(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDED_NAMES.has(entry.name)) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) total += countFiles(p);
    else if (entry.isFile()) total += 1;
  }
  return total;
}

async function githubApi(endpoint) {
  const res = await fetch(`https://api.github.com${endpoint}`, {
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: "application/vnd.github.v3+json",
      "User-Agent": "EduNex-Android-QuickSync",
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
    `Could not access repository ${target.repoSlug} for ${target.label} (HTTP ${info.status})`
  );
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

async function syncTarget(targetKey, mode = "auto") {
  requireToken();
  const target = ANDROID_SYNC_TARGETS[targetKey];
  if (!target) {
    throw new Error(`Unknown target '${targetKey}'. Use 'android'.`);
  }

  const localAbs = path.join(ROOT_DIR, target.localDir);
  const localFileCount = countFiles(localAbs);
  const remote = await resolveTargetRepo(target);

  const effectiveMode =
    mode !== "auto"
      ? mode
      : localFileCount === 0 && !remote.isEmpty
      ? "pull"
      : "push";

  console.log(`\n[${target.label}]`);
  console.log(`  Local path  : ${target.localDir} (${localFileCount} files)`);
  console.log(
    `  Remote repo : ${remote.repoSlug} (branch: ${remote.defaultBranch}, ${remote.privateRepo ? "PRIVATE" : "PUBLIC"}, ${remote.isEmpty ? "EMPTY" : "POPULATED"})`
  );
  console.log(`  Action mode : ${effectiveMode}`);

  if (effectiveMode === "status") {
    return { target: targetKey, mode: "status", localFileCount, remote };
  }

  const authUrl = `https://x-access-token:${TOKEN}@github.com/${remote.repoSlug}.git`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `edunex-sync-${target.key}-`));

  try {
    if (effectiveMode === "pull") {
      const allowEmpty = process.argv.includes("--allow-empty");
      if (remote.isEmpty) {
        if (allowEmpty) {
          console.log(
            `  Remote repository ${remote.repoSlug} is empty; skipping pull and keeping local ${target.localDir}.`
          );
          return {
            target: targetKey,
            mode: "pull",
            files: localFileCount,
            skippedEmpty: true,
            remote,
          };
        }
        throw new Error(`Remote repository ${remote.repoSlug} is empty; nothing to pull.`);
      }
      runGit(
        ["clone", "--depth", "1", "--branch", remote.defaultBranch, authUrl, tmpDir],
        ROOT_DIR
      );
      fs.mkdirSync(localAbs, { recursive: true });
      cleanDirExceptGit(localAbs);
      copyFilteredSync(tmpDir, localAbs);
      const pulledCount = countFiles(localAbs);
      console.log(`  Pulled ${pulledCount} files from ${remote.repoSlug} -> ${target.localDir}`);
      return { target: targetKey, mode: "pull", files: pulledCount, remote };
    }

    if (effectiveMode === "push") {
      if (localFileCount === 0) {
        throw new Error(`Local folder ${target.localDir} is empty or missing; refusing to push.`);
      }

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

      copyFilteredSync(localAbs, tmpDir);
      runGit(["config", "user.name", "EduNex Sync Bot"], tmpDir);
      runGit(["config", "user.email", "bot@edunex.app"], tmpDir);
      runGit(["add", "-A"], tmpDir);

      const statusOut = runGit(["status", "--porcelain"], tmpDir);
      if (!statusOut) {
        console.log(`  Already up to date with ${remote.repoSlug}.`);
        return { target: targetKey, mode: "push", changed: false, remote };
      }

      const commitMsg = `chore: sync ${target.label.toLowerCase()} (${new Date().toISOString()})`;
      runGit(["commit", "-m", commitMsg], tmpDir);
      try {
        runGit(["push", "-u", "origin", remote.defaultBranch], tmpDir);
        console.log(
          `  Pushed changes from ${target.localDir} -> ${remote.repoSlug} (${remote.defaultBranch})`
        );
        return { target: targetKey, mode: "push", changed: true, remote };
      } catch (pushErr) {
        const errText = `${pushErr?.stderr || ""} ${pushErr?.message || ""}`;
        if (errText.includes("workflow") && errText.includes("scope")) {
          console.warn(
            `  [Warning] PAT lacks 'workflow' scope; preserving remote .github/workflows and pushing app code only...`
          );
          runGit(["reset", "--soft", "HEAD~1"], tmpDir);
          runGit(["rm", "-rf", "--ignore-unmatch", ".github/workflows"], tmpDir);
          fs.rmSync(path.join(tmpDir, ".github", "workflows"), { recursive: true, force: true });
          try {
            runGit(["checkout", "HEAD", "--", ".github/workflows"], tmpDir);
          } catch {
            // Remote HEAD has no .github/workflows directory; keep it removed
          }
          runGit(["add", "-A"], tmpDir);
          const remainingStatus = runGit(["status", "--porcelain"], tmpDir);
          if (!remainingStatus) {
            console.log(
              `  App source files are already up to date with ${remote.repoSlug} (only .github/workflows differed and requires a PAT with 'workflow' scope).`
            );
            return {
              target: targetKey,
              mode: "push",
              changed: false,
              skippedWorkflows: true,
              remote,
            };
          }
          runGit(["commit", "-m", commitMsg], tmpDir);
          runGit(["push", "-u", "origin", remote.defaultBranch], tmpDir);
          console.log(
            `  Pushed app code changes from ${target.localDir} -> ${remote.repoSlug} (${remote.defaultBranch}) [skipped .github/workflows due to PAT scope]`
          );
          return {
            target: targetKey,
            mode: "push",
            changed: true,
            skippedWorkflows: true,
            remote,
          };
        }
        throw pushErr;
      }
    }

    throw new Error(`Unknown mode '${mode}'. Use auto, push, pull, or status.`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const validModes = new Set(["auto", "push", "pull", "status"]);
  let targetKey = "android";
  let mode = "status";

  if (args.length === 1) {
    const first = args[0].toLowerCase();
    if (validModes.has(first)) {
      mode = first;
    } else if (first === "all") {
      mode = "auto";
    } else {
      targetKey = first;
      mode = "auto";
    }
  } else if (args.length >= 2) {
    targetKey = args[0].toLowerCase() === "all" ? "android" : args[0].toLowerCase();
    mode = args[1].toLowerCase();
  }

  await syncTarget(targetKey, mode);
}

main().catch((err) => {
  console.error(`\n[Android Sync Error] ${redactToken(err.message)}`);
  process.exit(1);
});
