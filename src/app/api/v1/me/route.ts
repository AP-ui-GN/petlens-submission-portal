import { NextResponse } from "next/server";
import { principalFromAuthorization } from "@/server/auth/api-tokens";
import { problem } from "@/server/auth/request";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const principal = await principalFromAuthorization(request.headers.get("authorization"));
  if (!principal) return NextResponse.json(problem(401, "The token is missing or does not allow this."), { status: 401 });
  return NextResponse.json({ userId: principal.userId, role: principal.role, scopes: principal.scopes });
}
