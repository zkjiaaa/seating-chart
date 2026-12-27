import type { Metadata } from "next";
import { CheckoutReturn } from "@/components/AuthProvider";

export const metadata: Metadata = {
  title: "Confirming your Print-Ready Pass",
  robots: { index: false, follow: false },
};

export default function CheckoutReturnPage() {
  return (
    <section className="mx-auto max-w-lg px-6 py-24 text-center">
      
      <CheckoutReturn />
    </section>
  );
}
