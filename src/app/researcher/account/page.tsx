import Link from "next/link";

export default function ResearcherAccountPage() {
  return (
    <main className="mx-auto max-w-xl px-6 py-12">
      <h1 className="text-2xl font-semibold text-navy">Researcher account</h1>
      <form className="mt-6 space-y-3" method="post" action="/api/portal/session">
        <input type="hidden" name="intent" value="register" />
        <input type="hidden" name="kind" value="researcher" />
        <label className="block text-sm">Full name<input className="mt-1 w-full border border-line px-3 py-2" name="fullName" required /></label>
        <label className="block text-sm">Email<input className="mt-1 w-full border border-line px-3 py-2" name="email" type="email" required /></label>
        <label className="block text-sm">Password<input className="mt-1 w-full border border-line px-3 py-2" name="password" type="password" minLength={12} required /></label>
        <button className="border border-navy bg-navy px-4 py-2 text-sm font-semibold text-white" type="submit">Create account</button>
      </form>
      <form className="mt-8 space-y-3" method="post" action="/api/portal/session">
        <h2 className="text-lg font-semibold text-navy">Sign in</h2>
        <label className="block text-sm">Email<input className="mt-1 w-full border border-line px-3 py-2" name="email" type="email" required /></label>
        <label className="block text-sm">Password<input className="mt-1 w-full border border-line px-3 py-2" name="password" type="password" required /></label>
        <button className="border border-line px-4 py-2 text-sm" type="submit">Sign in</button>
      </form>
      <p className="mt-6 text-sm"><Link className="text-teal underline" href="/researcher/reset">Reset password</Link></p>
    </main>
  );
}
