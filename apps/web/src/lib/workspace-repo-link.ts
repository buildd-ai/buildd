/**
 * Resolve a declared repo ("owner/name", a URL) to the GitHub repo row the
 * workspace's team may link through. Shared by workspace create and update so
 * the two link a repo identically.
 */
import { db } from '@buildd/core/db';
import { githubRepos } from '@buildd/core/db/schema';
import { sql } from 'drizzle-orm';
import { sqlWhere } from '@buildd/core/db/relational-sql';
import { getInstallationOwnerTeamIds } from '@/lib/github-installation-access';
import { normalizeRepoFullName, normalizedRepoSql } from '@/lib/repo-scope';

export async function findLinkableGithubRepo(
  repoValue: string,
  teamId: string | null | undefined,
): Promise<{ id: string; installationId: string } | null> {
  const fullName = normalizeRepoFullName(repoValue);
  if (!fullName || !teamId) return null;
  const candidates = await db.query.githubRepos.findMany({
    // Normalized equality, not `ilike`: repo names may contain `_`, which LIKE
    // treats as a single-character wildcard.
    where: sqlWhere(sql`${normalizedRepoSql(githubRepos.fullName)} = ${fullName.toLowerCase()}`),
  });
  // Only through an installation that belongs to the workspace's team (see
  // lib/github-installation-access.ts); otherwise the declared repo stays unlinked.
  for (const ghRepo of candidates) {
    const ownerTeamIds = await getInstallationOwnerTeamIds(ghRepo.installationId);
    if (ownerTeamIds.includes(teamId)) return { id: ghRepo.id, installationId: ghRepo.installationId };
  }
  return null;
}
