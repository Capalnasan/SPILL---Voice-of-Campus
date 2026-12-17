export function isAllowedEmailDomain(email: string, allowedDomains: readonly string[]): boolean {
  if (!allowedDomains.length) return true;
  const parts = email.trim().split("@");
  if (parts.length !== 2 || !parts[0]) return false;
  const domain = parts[1].toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(domain)) return false;
  return allowedDomains.some((allowed) => allowed.startsWith("*.")
    ? domain.length > allowed.length - 1 && domain.endsWith(allowed.slice(1))
    : domain === allowed);
}
