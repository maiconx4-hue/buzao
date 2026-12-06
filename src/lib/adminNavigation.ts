// Navigation visibility only; the existing is_admin RPC and RLS authorize access.
export function showAdminNavigation(
  user: { email?: string } | null,
  isAdmin: boolean,
): boolean {
  return isAdmin && user?.email?.toLowerCase() === "maicon.x4@gmail.com";
}