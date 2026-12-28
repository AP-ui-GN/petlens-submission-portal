import { cookies } from "next/headers";
import { adminFromEnrollmentSession, adminFromSession } from "@/server/auth/admin";
import { mfaChallengeUser, startMfaEnrollment } from "@/server/auth/mfa";

export const dynamic = "force-dynamic";

export default async function AdminMfaPage() {
  const cookieStore = await cookies();
  const full = await adminFromSession(cookieStore.get("petlens_admin")?.value);
  if (full) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <p>Authenticator verification is complete.</p>
        <p className="mt-3 text-sm"><a className="text-teal underline" href="/admin">Continue</a></p>
      </main>
    );
  }
  const challenge = await mfaChallengeUser(cookieStore.get("petlens_admin_mfa")?.value);
  if (challenge) {
    return (
      <main className="mx-auto max-w-xl px-6 py-16">
        <h1 className="text-2xl font-semibold text-navy">Authenticator code</h1>
        <p className="mt-3 text-sm text-muted">Enter the 6-digit code from the authenticator app, or one unused recovery code.</p>
        <form className="mt-6 space-y-3" method="post" action="/api/admin/mfa/verify">
          <label className="block text-sm">Authenticator code<input className="mt-1 w-full border border-line px-3 py-2" name="code" inputMode="numeric" autoComplete="one-time-code" /></label>
          <label className="block text-sm">Recovery code<input className="mt-1 w-full border border-line px-3 py-2" name="recoveryCode" autoComplete="off" /></label>
          <button className="border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white" type="submit">Verify</button>
        </form>
      </main>
    );
  }
  const enrollment = await adminFromEnrollmentSession(cookieStore.get("petlens_admin")?.value);
  if (!enrollment) {
    return <main className="mx-auto max-w-xl px-6 py-16"><p>Administrator sign-in is required.</p></main>;
  }
  if (enrollment.mustChangePassword) {
    return <main className="mx-auto max-w-xl px-6 py-16"><p><a className="text-teal underline" href="/admin/password">Change the temporary administrator password</a> before authenticator enrollment.</p></main>;
  }
  const started = await startMfaEnrollment(enrollment.userId);
  const csrf = cookieStore.get("petlens_csrf")?.value ?? "";
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <h1 className="text-2xl font-semibold text-navy">Enroll an authenticator</h1>
      <p className="mt-3 text-sm text-muted">Scan this QR code with an authenticator app, or enter the setup key manually. The platform-owner role stays in place during enrollment.</p>
      <div className="mt-6" dangerouslySetInnerHTML={{ __html: started.qrSvg }} />
      <p className="mt-4 break-all text-sm">Setup key: {started.secret}</p>
      <form className="mt-6 space-y-3" method="post" action="/api/admin/mfa/enroll">
        <input type="hidden" name="csrf" value={csrf} />
        <label className="block text-sm">Authenticator code<input className="mt-1 w-full border border-line px-3 py-2" name="code" inputMode="numeric" autoComplete="one-time-code" required /></label>
        <button className="border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white" type="submit">Confirm enrollment</button>
      </form>
    </main>
  );
}
