import type { Metadata } from "next";
import SeatFinderClient from "@/components/SeatFinderClient";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "查询您的座位",
  description: "输入姓名快速查询您的宴会或活动桌号与座位位置。",
  robots: { index: false, follow: false },
};

export default function FindPage() {
  return <SeatFinderClient />;
}
