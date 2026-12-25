// Usage: node <skill>/scripts/setup.mjs <project folder> [--ply2d <folder of an already built ply2d>]
// Gets a project ready to convert a sprite:
//   <proyecto>/ply2d/        ply2d pinned to the version the kit was calibrated with, built
//   <proyecto>/kit/          copy of the kit (analyze, view, build, review, verify)
//   <proyecto>/character.mjs character template, only if it doesn't exist yet
// Safe to repeat: it updates kit/ and doesn't touch character.mjs or the output.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = "https://github.com/danielwh2/ply2d.git";
const COMMIT = "d375859b6950fd9b33c91dbf69a991bbf1e4a784";   // ply2d 0.1.1
const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const pi = args.indexOf("--ply2d");
const reuse = pi >= 0 ? path.resolve(args.splice(pi, 2)[1] ?? "") : null;
if (!args[0]) { console.error("Usage: node setup.mjs <project folder> [--ply2d <already built ply2d>]"); process.exit(2); }
const project = path.resolve(args[0]);
const ply = path.join(project, "ply2d");
fs.mkdirSync(project, { recursive: true });

const run = (cmd, argv, cwd, shell = false) => {
  console.log(`> ${cmd} ${argv.join(" ")}`);
  const r = spawnSync(cmd, argv, { cwd, stdio: "inherit", shell });
  if (r.status !== 0) { console.error(`\nFailed: ${cmd} ${argv.join(" ")} (in ${cwd})`); process.exit(1); }
};

if (fs.existsSync(path.join(ply, "dist", "index.js"))) console.log("ply2d is already built in the project.");
else if (reuse) {
  if (!fs.existsSync(path.join(reuse, "dist", "index.js"))) { console.error(`${reuse} has no dist/index.js: it is not a built ply2d`); process.exit(1); }
  fs.symlinkSync(reuse, ply, "junction");
  console.log(`ply2d linked from ${reuse}`);
} else {
  // Clone pinned to a commit: the kit fixes specific things in this version (see references/ply2d.md).
  fs.mkdirSync(ply, { recursive: true });
  run("git", ["init", "-q"], ply);
  run("git", ["remote", "add", "origin", REPO], ply);
  run("git", ["fetch", "-q", "--depth", "1", "origin", COMMIT], ply);
  run("git", ["checkout", "-q", "FETCH_HEAD"], ply);
  // --ignore-scripts: no third-party install script is run.
  // --legacy-peer-deps: without it npm fails to resolve the development dependencies.
  run("npm", ["install", "--ignore-scripts", "--legacy-peer-deps", "--no-audit", "--no-fund"], ply, true);
  // `npm run build` uses rm -rf and doesn't work in the Windows console: its steps are done by hand.
  run(process.execPath, [path.join("node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"], ply);
  if (fs.existsSync(path.join(ply, "scripts", "postbuild.mjs"))) run(process.execPath, [path.join("scripts", "postbuild.mjs")], ply);
}

fs.rmSync(path.join(project, "kit"), { recursive: true, force: true });
fs.cpSync(path.join(here, "kit"), path.join(project, "kit"), { recursive: true });
const chFile = path.join(project, "character.mjs");
if (!fs.existsSync(chFile)) fs.copyFileSync(path.join(here, "..", "assets", "character_template.mjs"), chFile);

run(process.execPath, [path.join("kit", "selftest.mjs")], project);
console.log(`\nProject ready in ${project}
  1. node kit/analyze.mjs <sheet.png> [...]    measure the sprites (the rest pose one first)
  2. edit character.mjs                        model (template included)
     node kit/view.mjs [section] [frames]      see a frame next to the sprite while you model
     node kit/dump.mjs [section] [frame]       the same pixel by pixel, for fine-tuning
     node kit/overlap.mjs [section]            parts that go through each other
  3. node kit/build.mjs                        build everything into out/
  4. look at out/review/*.png and annotate with node kit/review.mjs <section> "notes"
  5. node kit/verify.mjs                       the guarantees`);
