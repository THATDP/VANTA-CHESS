import type { Metadata } from "next";
import { OnlineView } from "@/features/online/OnlineView";

export const metadata: Metadata = {
  title: "Online",
  description: "Jogue partidas online validadas pelo servidor no VANTA CHESS.",
};

export default function OnlinePage() {
  return <OnlineView />;
}
