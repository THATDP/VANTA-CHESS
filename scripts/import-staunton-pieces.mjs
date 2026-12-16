import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";

const EXPECTED_SOURCE_REVISION = "cef2c79445380c5bffec461a80c7c91caf89b3b2";
const sourceRoot = process.argv[2] ? resolve(process.argv[2]) : "";
assert(sourceRoot, "Usage: npm run import:staunton -- /path/to/Staunton-Pieces-checkout");
const sourceRevision = execFileSync("git", ["-C", sourceRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.equal(sourceRevision, EXPECTED_SOURCE_REVISION, `Expected Staunton-Pieces ${EXPECTED_SOURCE_REVISION}, got ${sourceRevision}`);

const licensePath = join(sourceRoot, "LICENSE");
const license = await readFile(licensePath);
const licenseText = license.toString("utf8");
assert.match(licenseText, /The MIT License \(MIT\)/);
assert.match(licenseText, /Copyright \(c\) 2014 clarkerubber/);

const sets = [
  ["s3d-wood", "Wood"],
  ["s3d-modern", "ModernWood"],
  ["s3d-metal", "Metal"],
  ["s3d-glass", "Glass"],
  ["s3d-jade", "ModernJade"],
];
const colors = [["White", "w"], ["Black", "b"]];
const pieces = [["King", "K"], ["Queen", "Q"], ["Rook", "R"], ["Bishop", "B"], ["Knight", "N"], ["Pawn", "P"]];
const outputRoot = resolve("public/pieces");

async function sourceFile(directory, names) {
  for (const name of names) {
    const file = join(directory, name);
    try {
      await access(file);
      return file;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  throw new Error(`Missing source render: ${names.join(" or ")} in ${directory}`);
}

async function importRender(input, output) {
  const source = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const encoded = await sharp(input).webp({ lossless: true, exact: true, effort: 6 }).toBuffer();
  const decoded = await sharp(encoded).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(decoded.info.width, source.info.width, `Width changed in ${output}`);
  assert.equal(decoded.info.height, source.info.height, `Height changed in ${output}`);
  assert.equal(decoded.info.channels, 4, `Expected RGBA output for ${output}`);
  assert(source.data.equals(decoded.data), `Lossless RGBA mismatch for ${output}`);
  await writeFile(output, encoded);
}

let imported = 0;
for (const [setId, sourceSet] of sets) {
  const inputDirectory = join(sourceRoot, "Renders", sourceSet, "Scaled");
  const outputDirectory = join(outputRoot, setId);
  await mkdir(outputDirectory, { recursive: true });

  for (const [colorName, colorCode] of colors) {
    for (const [pieceName, pieceCode] of pieces) {
      const input = await sourceFile(inputDirectory, [`${colorName}-${pieceName}.png`, `${colorName} ${pieceName}.png`]);
      await importRender(input, join(outputDirectory, `${colorCode}${pieceCode}.webp`));
      imported += 1;

      if (pieceCode === "B" || pieceCode === "N") {
        const flipped = await sourceFile(inputDirectory, [`${colorName}-${pieceName}-Flipped.png`]);
        await importRender(flipped, join(outputDirectory, `${colorCode}${pieceCode}-flipped.webp`));
        imported += 1;
      }
    }
  }
  console.log(`Imported ${setId} from Renders/${sourceSet}/Scaled`);
}

await writeFile(join(outputRoot, "STAUNTON-PIECES-LICENSE.txt"), license);
assert.equal(imported, 80);
console.log(`Verified and imported ${imported} lossless WebP renders from ${sourceRevision}.`);
