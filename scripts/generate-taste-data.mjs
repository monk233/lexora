// Refresh the checked-in Taste 2.6 style/palette catalogue from the locally
// installed design-taste-frontend skill. Run after updating that skill:
//   node scripts/generate-taste-data.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const skillDir =
  process.env.TASTE_SKILL_DIR ||
  path.join(os.homedir(), ".agents", "skills", "design-taste-frontend");
const read = (name) => JSON.parse(fs.readFileSync(path.join(skillDir, "library", name), "utf8"));
const styles = read("styles.json");
const palettes = read("palettes.json");
const types = read("type.json");

const output = {
  source: "design-taste-frontend 2.6.0",
  styles: styles.map(({ id, family, kinds, media, shape, nav, motion, hint, opening, turn, phone }) => ({
    id,
    family,
    kinds,
    media,
    shape,
    nav,
    motion,
    hint,
    opening,
    turn,
    phone,
  })),
  palettes: palettes.map(
    ({ id, name, tags, trades, fits, bg, surface, ink, muted, accent, accentInk, fields = [], note }) => ({
      id,
      name,
      tags,
      trades,
      fits,
      bg,
      surface,
      ink,
      muted,
      accent,
      accentInk,
      fields,
      note,
    })
  ),
  typeCount: types.length,
};

const target = path.resolve("frontend/src/lib/taste/taste-data.json");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, `${JSON.stringify(output, null, 2)}\n`);
console.log(`[taste] ${output.styles.length} styles, ${output.palettes.length} palettes -> ${target}`);
