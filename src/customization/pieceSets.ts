import type { Color, PieceType } from "@/core/chess/types";
import { publicAssetPath } from "@/utils/publicPath";

export type PieceCategory = "Clássico" | "Elegante" | "Moderno" | "Minimalista" | "Temático" | "3D";

export interface PieceSetDef {
  id: string;
  name: string;
  category: PieceCategory;
  ext: "svg" | "webp";
  description: string;
  author: string;
  license: string;
  licenseUrl: string;
  source: string;
}

const LILA = "https://github.com/lichess-org/lila/tree/master/public/piece/";
const STAUNTON = "https://github.com/clarkerubber/Staunton-Pieces";
const STAUNTON_LICENSE = publicAssetPath("/pieces/STAUNTON-PIECES-LICENSE.txt");
const MIT = "https://opensource.org/license/mit";
const GPL2 = "https://www.gnu.org/licenses/old-licenses/gpl-2.0.html";

/**
 * Todos os conjuntos abaixo têm licença livre que permite redistribuição
 * (verificado no arquivo COPYING.md do repositório lichess-org/lila e nos
 * repositórios originais). Conjuntos CC BY-NC-SA foram deliberadamente excluídos.
 */
export const PIECE_SETS: readonly PieceSetDef[] = [
  {
    id: "cburnett",
    name: "Cburnett",
    category: "Clássico",
    ext: "svg",
    description: "O padrão da internet: silhuetas Staunton nítidas e legíveis.",
    author: "Colin M. L. Burnett",
    license: "GPL-2.0+",
    licenseUrl: GPL2,
    source: LILA + "cburnett",
  },
  {
    id: "merida",
    name: "Merida",
    category: "Clássico",
    ext: "svg",
    description: "Fonte tipográfica tradicional de livros e revistas de xadrez.",
    author: "Armando Hernandez Marroquin",
    license: "GPL-2.0+",
    licenseUrl: GPL2,
    source: LILA + "merida",
  },
  {
    id: "mpchess",
    name: "MP Chess",
    category: "Clássico",
    ext: "svg",
    description: "Traço fino de publicação, inspirado em diagramas impressos.",
    author: "Maxime Chupin",
    license: "GPL-3.0+",
    licenseUrl: "https://www.gnu.org/licenses/gpl-3.0.html",
    source: LILA + "mpchess",
  },
  {
    id: "chessnut",
    name: "Chessnut",
    category: "Elegante",
    ext: "svg",
    description: "Linhas suaves e proporções equilibradas, de aspecto refinado.",
    author: "Alexis Luengas",
    license: "Apache-2.0",
    licenseUrl: "https://www.apache.org/licenses/LICENSE-2.0",
    source: LILA + "chessnut",
  },
  {
    id: "firi",
    name: "Firi",
    category: "Moderno",
    ext: "svg",
    description: "Peças contemporâneas de formas limpas.",
    author: "James Faure",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    source: "https://github.com/jfaure/Firi-pieceset",
  },
  {
    id: "rhosgfx",
    name: "RhosGFX",
    category: "Moderno",
    ext: "svg",
    description: "Estilo gráfico vetorial, com personalidade própria.",
    author: "RhosGFX",
    license: "CC0 1.0 (domínio público)",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    source: LILA + "rhosgfx",
  },
  {
    id: "shapes",
    name: "Shapes",
    category: "Minimalista",
    ext: "svg",
    description: "Geometria pura: cada peça é reduzida a formas essenciais.",
    author: "flugsio",
    license: "CC BY-SA 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    source: "https://github.com/flugsio/chess_shapes",
  },
  {
    id: "kiwen",
    name: "Kiwen Suwi",
    category: "Minimalista",
    ext: "svg",
    description: "Ícones abstratos e inconfundíveis, de leitura imediata.",
    author: "neverRare",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    source: "https://github.com/neverRare",
  },
  {
    id: "spatial",
    name: "Spatial",
    category: "Moderno",
    ext: "svg",
    description: "Volume sutil com sombreamento, sem perder a leveza do vetor.",
    author: "Maurizio Monge",
    license: "MIT",
    licenseUrl: MIT,
    source: "https://github.com/maurimo/chess-art",
  },
  {
    id: "fantasy",
    name: "Fantasia",
    category: "Temático",
    ext: "svg",
    description: "Figuras ilustradas, com ar de jogo de aventura.",
    author: "Maurizio Monge",
    license: "MIT",
    licenseUrl: MIT,
    source: "https://github.com/maurimo/chess-art",
  },
  {
    id: "celtic",
    name: "Celta",
    category: "Temático",
    ext: "svg",
    description: "Ornamentos entrelaçados de inspiração celta.",
    author: "Maurizio Monge",
    license: "MIT",
    licenseUrl: MIT,
    source: "https://github.com/maurimo/chess-art",
  },
  {
    id: "s3d-wood",
    name: "Staunton Madeira",
    category: "3D",
    ext: "webp",
    description: "Peças renderizadas em 3D, madeira clara e escura.",
    author: "James Clarke",
    license: "MIT",
    licenseUrl: STAUNTON_LICENSE,
    source: STAUNTON,
  },
  {
    id: "s3d-modern",
    name: "Madeira Moderna",
    category: "3D",
    ext: "webp",
    description: "Staunton 3D com acabamento contemporâneo em madeira.",
    author: "James Clarke",
    license: "MIT",
    licenseUrl: STAUNTON_LICENSE,
    source: STAUNTON,
  },
  {
    id: "s3d-metal",
    name: "Metal",
    category: "3D",
    ext: "webp",
    description: "Staunton 3D em metal escovado.",
    author: "James Clarke",
    license: "MIT",
    licenseUrl: STAUNTON_LICENSE,
    source: STAUNTON,
  },
  {
    id: "s3d-glass",
    name: "Vidro",
    category: "3D",
    ext: "webp",
    description: "Staunton 3D translúcido em vidro.",
    author: "James Clarke",
    license: "MIT",
    licenseUrl: STAUNTON_LICENSE,
    source: STAUNTON,
  },
  {
    id: "s3d-jade",
    name: "Jade",
    category: "3D",
    ext: "webp",
    description: "Staunton 3D em jade e marfim.",
    author: "James Clarke",
    license: "MIT",
    licenseUrl: STAUNTON_LICENSE,
    source: STAUNTON,
  },
];

export const PIECE_CATEGORIES: PieceCategory[] = [
  "Clássico",
  "Elegante",
  "Moderno",
  "Minimalista",
  "Temático",
  "3D",
];

export function getPieceSet(id: string): PieceSetDef {
  return PIECE_SETS.find((s) => s.id === id) ?? PIECE_SETS[0];
}

export function pieceUrl(setId: string, color: Color, type: PieceType): string {
  const set = getPieceSet(setId);
  return publicAssetPath(`/pieces/${set.id}/${color}${type.toUpperCase()}.${set.ext}`);
}

const preloaded = new Set<string>();

/** Pré-carrega as 12 imagens para evitar piscar ao trocar de conjunto. */
export function preloadPieceSet(setId: string) {
  if (typeof window === "undefined" || preloaded.has(setId)) return;
  preloaded.add(setId);
  for (const c of ["w", "b"] as Color[])
    for (const t of ["k", "q", "r", "b", "n", "p"] as PieceType[]) {
      const img = new Image();
      img.src = pieceUrl(setId, c, t);
    }
}
