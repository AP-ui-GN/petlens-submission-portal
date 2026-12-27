import { Suspense } from "react";
import { OwnerStatusForm } from "@/components/owner-status-form";

export default function OwnerStatusPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-xl px-6 py-12"><p>Loading status…</p></main>}>
      <OwnerStatusForm />
    </Suspense>
  );
}
