import { cookies } from "next/headers";
import { adminFromSession, isAdministrativeRole } from "@/server/auth/admin";
import { portalAccountFromSession } from "@/server/auth/portal";

export type DataCenterScope =
  | { kind: "all"; adminId: number }
  | { kind: "dataset"; userId: number }
  | { kind: "portal"; email: string; accountId: number };

export async function dataCenterScopeFromCookies(cookieStore?: Awaited<ReturnType<typeof cookies>>) {
  const store = cookieStore ?? (await cookies());
  const admin = await adminFromSession(store.get("petlens_admin")?.value);
  const portal = await portalAccountFromSession(store.get("petlens_portal")?.value);
  if (admin && isAdministrativeRole(admin.role)) {
    return { kind: "all" as const, adminId: admin.userId };
  }
  if (admin?.role === "dataset_user") {
    return { kind: "dataset" as const, userId: admin.userId };
  }
  if (portal) {
    return { kind: "portal" as const, email: portal.email, accountId: portal.accountId };
  }
  return null;
}
