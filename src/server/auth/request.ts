import { NextResponse } from "next/server";
import { principalFromAuthorization, scopeAllows } from "@/server/auth/api-tokens";

export async function requireScope(request: Request, scope: string) {
  const principal = await principalFromAuthorization(request.headers.get("authorization"));
  if (!principal || !scopeAllows(principal.role, principal.scopes, scope)) {
    return { principal: null, response: NextResponse.json(problem(401, "The token is missing or does not allow this."), { status: 401 }) };
  }
  return { principal, response: null };
}

export function problem(status: number, detail: string, code = "unauthorized") {
  return { type: "about:blank", title: status === 404 ? "Not found" : "Request failed", status, detail, code };
}
