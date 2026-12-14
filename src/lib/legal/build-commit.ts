/**
 * The commit a build was made from, for `/licenses` (`src/lib/legal/config.ts` reads
 * `VATRA_COMMIT` and shows "not recorded" without it).
 *
 * It has to be resolved at BUILD time and injected through `next.config.ts`'s `env`, because the
 * runtime is `next start` under systemd and the container runs the traced server: neither keeps the
 * repository, and no CI variable is present any more.
 *
 * Order: an explicit `VATRA_COMMIT` (a release pipeline setting it on purpose), then the commit the
 * continuous-integration provider exports, then the local repository. Unknown stays null rather than
 * guessing — a wrong commit on a legal page is worse than an honest "not recorded".
 */
export function resolveBuildCommit(
  env: Record<string, string | undefined>,
  readLocalHead: () => string | null,
): string | null {
  const explicit = (env.VATRA_COMMIT ?? "").trim();
  if (explicit) return explicit;

  // GitHub Actions, then Vercel: the two places this repo is built without a working copy.
  for (const key of ["GITHUB_SHA", "VERCEL_GIT_COMMIT_SHA"] as const) {
    const value = (env[key] ?? "").trim();
    if (value) return value;
  }

  try {
    return readLocalHead();
  } catch {
    // No git (a tarball, a container build context): not knowing is a valid answer.
    return null;
  }
}
