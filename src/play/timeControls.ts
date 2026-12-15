import type { TimeControl } from "@/core/controller/types";

export interface TimeControlPreset extends TimeControl {
  id: string;
  label: string;
  group: string;
}

export const TIME_CONTROLS: readonly TimeControlPreset[] = [
  { id: "none", label: "Sem relógio", group: "Livre", initialSec: 0, incrementSec: 0 },
  { id: "1+0", label: "1 min", group: "Bullet", initialSec: 60, incrementSec: 0 },
  { id: "3+0", label: "3 min", group: "Blitz", initialSec: 180, incrementSec: 0 },
  { id: "3+2", label: "3 | 2", group: "Blitz", initialSec: 180, incrementSec: 2 },
  { id: "5+0", label: "5 min", group: "Blitz", initialSec: 300, incrementSec: 0 },
  { id: "10+0", label: "10 min", group: "Rápida", initialSec: 600, incrementSec: 0 },
  { id: "15+10", label: "15 | 10", group: "Rápida", initialSec: 900, incrementSec: 10 },
  { id: "30+0", label: "30 min", group: "Clássica", initialSec: 1800, incrementSec: 0 },
];

export function getTimeControl(id: string): TimeControlPreset {
  return TIME_CONTROLS.find((t) => t.id === id) ?? TIME_CONTROLS[0];
}
