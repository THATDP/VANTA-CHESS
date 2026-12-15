import type { Metadata } from "next";
import { Suspense } from "react";
import { AnalysisView } from "@/features/analysis/AnalysisView";

export const metadata: Metadata = { title: "Análise" };

export default function AnalysisPage() {
  return (
    <Suspense fallback={null}>
      <AnalysisView />
    </Suspense>
  );
}
