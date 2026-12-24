/** "2026.12.08 · 788aed1": the commit's date (Taipei) and its short sha, as 設定 shows it */
export function versionLabel(version: string): string {
  const at = version.indexOf("-");
  return at < 0 ? version : `${version.slice(0, at)} · ${version.slice(at + 1)}`;
}
