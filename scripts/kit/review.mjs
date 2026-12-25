// Usage: node kit/review.mjs <section> "<what you saw>" [output folder]
//      node kit/review.mjs                      (lists what is pending)
// Records the visual review of a section (rest or an animation) of the version that is in
// the output folder right now. If a single byte of that section changes afterwards, the
// review is no longer valid and must be repeated: that is why it is saved with its fingerprint.
// The notes are for whoever receives the model: say what you looked at and saw, not "all good".
import fs from "node:fs";
import path from "node:path";
import { helpIfAsked } from "./lib/cli.mjs";

helpIfAsked(import.meta.url);

const [tag, notes, out = "out"] = process.argv.slice(2);
const file = path.resolve(out, "review", "review.json");
if (!fs.existsSync(file)) { console.error(`${file} not found: run node kit/build.mjs first`); process.exit(2); }
const review = JSON.parse(fs.readFileSync(file, "utf8"));
if (!tag) {
  for (const [t, r] of Object.entries(review)) {
    console.log(`${r.reviewed ? "reviewed" : "PENDING "} ${t} (fingerprint ${r.fingerprint})`);
    if (!r.reviewed) {
      for (const im of r.images) console.log(`    ${path.join(out, im.file)} — ${im.what}`);
      if (r.previousNotes) console.log(`    notes from the previous version: ${r.previousNotes}`);
    }
  }
  process.exit(0);
}
if (!review[tag]) { console.error(`There is no section "${tag}". Available: ${Object.keys(review).join(", ")}`); process.exit(2); }
if (!notes || notes.trim().length < 40) {
  console.error("Write what you saw (40 characters or more): which directions and frames you looked at, which defects you searched for and what you found.");
  process.exit(2);
}
review[tag] = { ...review[tag], reviewed: true, notes: notes.trim() };
delete review[tag].previousNotes;
fs.writeFileSync(file, JSON.stringify(review, null, 2) + "\n");
console.log(`"${tag}" reviewed at fingerprint ${review[tag].fingerprint}.`);
