import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PIECE_SETS, pieceUrl } from "@/customization/pieceSets";
import type { Color, PieceType } from "@/core/chess/types";

const PUBLIC_DIR = join(process.cwd(), "public");
const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
const COLORS: Color[] = ["w", "b"];
const PIECES: PieceType[] = ["k", "q", "r", "b", "n", "p"];

// The board renderer draws images; the Staunton sets below are original pre-rendered
// raster renders, not evidence of interactive 3D geometry.
const VECTOR_SETS = PIECE_SETS.filter((set) => set.ext === "svg");
const STAUNTON_SETS = PIECE_SETS.filter((set) => set.id.startsWith("s3d-"));
const STAUNTON_DIRS = ["s3d-wood", "s3d-modern", "s3d-metal", "s3d-glass", "s3d-jade"];
const STAUNTON_FLIPPED = ["wB-flipped.webp", "wN-flipped.webp", "bB-flipped.webp", "bN-flipped.webp"];
const STAUNTON_NOTICE = readFileSync(join(PUBLIC_DIR, "pieces", "STAUNTON-PIECES-NOTICE.txt"), "utf8");
const STAUNTON_LICENSE = readFileSync(join(PUBLIC_DIR, "pieces", "STAUNTON-PIECES-LICENSE.txt"), "utf8");

describe("vector piece-set assets", () => {
  it("ships each selectable SVG piece at the URL used by the board", () => {
    expect(VECTOR_SETS.length).toBeGreaterThan(0);
    for (const set of VECTOR_SETS) {
      for (const color of COLORS) {
        for (const type of PIECES) {
          const filename = `${color}${type.toUpperCase()}.svg`;
          const relativePath = `pieces/${set.id}/${filename}`;
          expect(pieceUrl(set.id, color, type)).toBe(`${BASE_PATH}/${relativePath}`);
          expect(readFileSync(join(PUBLIC_DIR, relativePath), "utf8")).toMatch(/<svg[\s>]/i);
        }
      }
    }
  });
});

describe("Staunton pre-rendered piece assets", () => {
  it("preserves all five catalog sets and the upstream color/piece/flipped variants", () => {
    expect(STAUNTON_SETS.map((set) => set.id)).toEqual(STAUNTON_DIRS);
    expect(STAUNTON_LICENSE).toContain("The MIT License (MIT)");
    expect(STAUNTON_LICENSE).toContain("Copyright (c) 2014 clarkerubber");
    expect(STAUNTON_NOTICE).toContain("cef2c79445380c5bffec461a80c7c91caf89b3b2");

    const expectedFiles = [
      ...COLORS.flatMap((color) => PIECES.map((type) => `${color}${type.toUpperCase()}.webp`)),
      ...STAUNTON_FLIPPED,
    ].sort();

    for (const set of STAUNTON_SETS) {
      const relativeDir = `pieces/${set.id}`;
      expect(set.license).toBe("MIT");
      expect(set.licenseUrl).toBe(`${BASE_PATH}/pieces/STAUNTON-PIECES-LICENSE.txt`);
      expect(readdirSync(join(PUBLIC_DIR, relativeDir)).sort()).toEqual(expectedFiles);
      for (const color of COLORS) {
        for (const type of PIECES) {
          const filename = `${color}${type.toUpperCase()}.webp`;
          expect(pieceUrl(set.id, color, type)).toBe(`${BASE_PATH}/${relativeDir}/${filename}`);
        }
      }
      for (const filename of expectedFiles) {
        const bytes = readFileSync(join(PUBLIC_DIR, relativeDir, filename));
        expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
        expect(bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");
      }
    }
  });
});
