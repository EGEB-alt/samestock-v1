export function formatDateTime(isoString: string | null | undefined): string {
  if (!isoString) return "Never";
  return new Date(isoString).toLocaleString("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hour12: true,
  }) + " (UTC)";
}
