import type { Metadata } from "next";
import { PlayView } from "@/features/play/PlayView";

export const metadata: Metadata = { title: "Jogar" };

export default function PlayPage() {
  return <PlayView />;
}
