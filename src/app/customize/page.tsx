import type { Metadata } from "next";
import { CustomizeView } from "@/features/customize/CustomizeView";

export const metadata: Metadata = { title: "Personalização" };

export default function CustomizePage() {
  return <CustomizeView />;
}
