import type { Metadata } from "next";
import { TrainingView } from "@/features/training/TrainingView";
export const metadata: Metadata = { title: "Treino" };
export default function TrainingPage() { return <TrainingView />; }
