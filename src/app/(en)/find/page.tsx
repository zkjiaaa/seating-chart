import type { Metadata } from "next";
import SeatFinderClient from "@/components/SeatFinderClient";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Find your seat",
  description: "Type your name to find your assigned table and seat number.",
  robots: { index: false, follow: false },
};

export default function FindPage() {
  return <SeatFinderClient />;
}
