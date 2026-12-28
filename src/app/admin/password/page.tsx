import { cookies } from "next/headers";
import { adminFromEnrollmentSession } from "@/server/auth/admin";

export const dynamic = "force-dynamic";

export default async function AdminPasswordPage() {
  const cookieStore = await cookies();
  const admin = await adminFromEnrollmentSession(cookieStore.get("petlens_admin")?.value);
  if (!admin) {
    return <main className="mx-auto max-w-xl px-6 py-16"><p>Administrator sign-in is required.</p></main>;
  }
  const csrf = cookieStore.get("petlens_csrf")?.value ?? "";
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <h1 className="text-2xl font-semibold text-navy">Change administrator password</h1>
      <p className="mt-3 text-sm text-muted">A temporary bootstrap password must be replaced before ordinary administration continues.</p>
      <form className="mt-6 space-y-3" method="post" action="/api/admin/password">
        <input type="hidden" name="csrf" value={csrf} />
        <label className="block text-sm">Current password<input className="mt-1 w-full border border-line px-3 py-2" name="currentPassword" type="password" required /></label>
        <label className="block text-sm">New password<input className="mt-1 w-full border border-line px-3 py-2" name="newPassword" type="password" required minLength={12} /></label>
        <button className="border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white" type="submit">Save password</button>
      </form>
    </main>
  );
}
