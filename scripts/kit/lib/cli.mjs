// What the command line of the kit's utilities has in common.
import fs from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * With `--help` or `-h` (before `--`) it prints the command's own usage header, which is
 * the block of comments its file starts with, and exits without doing anything else.
 */
export function helpIfAsked(metaUrl, argv = process.argv.slice(2)) {
  const cut = argv.indexOf("--");
  const own = cut < 0 ? argv : argv.slice(0, cut);
  if (!own.includes("--help") && !own.includes("-h")) return;
  const head = [];
  for (const line of fs.readFileSync(fileURLToPath(metaUrl), "utf8").split(/\r?\n/)) {
    if (!line.startsWith("//")) break;
    head.push(line.replace(/^\/\/ ?/, ""));
  }
  console.log(head.join("\n"));
  process.exit(0);
}

/** An integer range "from..to" (also "from-to" and "from:to") → [from, to]. */
export function intRange(s, what) {
  if (s === undefined) return null;
  const m = String(s).match(/^(\d+)(?:\.\.|-|:)(\d+)$/);
  if (!m || +m[1] > +m[2]) throw new Error(`--${what} from..to (e.g. --${what} 96..130)`);
  return [+m[1], +m[2]];
}
