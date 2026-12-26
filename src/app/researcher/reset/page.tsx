export default function ResearcherResetPage() {
  return (
    <main className="mx-auto max-w-xl px-6 py-12">
      <h1 className="text-2xl font-semibold text-navy">Reset password</h1>
      <form className="mt-6 space-y-3" method="post" action="/api/portal/reset">
        <input type="hidden" name="intent" value="request" />
        <label className="block text-sm">Email<input className="mt-1 w-full border border-line px-3 py-2" name="email" type="email" required /></label>
        <button className="border border-navy bg-navy px-4 py-2 text-sm text-white" type="submit">Request reset</button>
      </form>
      <form className="mt-8 space-y-3" method="post" action="/api/portal/reset">
        <input type="hidden" name="intent" value="confirm" />
        <label className="block text-sm">Reset token<input className="mt-1 w-full border border-line px-3 py-2" name="token" required /></label>
        <label className="block text-sm">New password<input className="mt-1 w-full border border-line px-3 py-2" name="password" type="password" minLength={12} required /></label>
        <button className="border border-line px-4 py-2 text-sm" type="submit">Set new password</button>
      </form>
    </main>
  );
}
