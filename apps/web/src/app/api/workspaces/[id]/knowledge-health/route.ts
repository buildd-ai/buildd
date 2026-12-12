import { NextRequest, NextResponse } from 'next/server';
import { getKnowledgeHealth, getWorkspaceVoyageBudget } from '@buildd/core/knowledge-store';
import { getCurrentUser } from '@/lib/auth-helpers';
import { authenticateApiKey } from '@/lib/api-auth';
import { verifyWorkspaceAccess, verifyAccountWorkspaceAccess } from '@/lib/team-access';
import { getIngestSwitchHealth } from '@/lib/knowledge-ingest-switch';
import { loadWorkspaceEmbeddingUsage } from '@/lib/team-embedding-usage';

// Read-only. Workspace-scoped auth mirrors the skills route: OAuth/session users
// must be workspace members; API keys must belong to the workspace's team; dev
// mode is open (matches the sibling routes' local-dev convenience).
async function authenticateRequest(req: NextRequest) {
    const authHeader = req.headers.get('authorization');
    const apiKey = authHeader?.replace('Bearer ', '') || null;

    if (apiKey) {
        const account = await authenticateApiKey(apiKey, req);
        if (account) {
            return { type: 'api' as const, account };
        }
        // Invalid/unrecognized token — fall through to session auth.
    }

    if (process.env.NODE_ENV !== 'development') {
        const user = await getCurrentUser();
        if (user) return { type: 'session' as const, user };
    } else {
        return { type: 'dev' as const };
    }

    return null;
}

// GET /api/workspaces/[id]/knowledge-health
export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const { id } = await params;
    const auth = await authenticateRequest(req);
    if (!auth) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (auth.type === 'session') {
        const access = await verifyWorkspaceAccess(auth.user.id, id);
        if (!access) return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
    } else if (auth.type === 'api') {
        const hasAccess = await verifyAccountWorkspaceAccess(auth.account, id);
        if (!hasAccess) return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
    }

    try {
        const [health, voyageBudget, ingest, embeddingUsage] = await Promise.all([
            getKnowledgeHealth(id),
            // A notice, not the page: failing to read it never hides the health panel.
            getWorkspaceVoyageBudget(id).catch(() => null),
            // The per-workspace ingest switch and how many jobs it skipped. Same
            // rule as the budget: unreadable means the panel shows no switch state.
            getIngestSwitchHealth(id).catch(() => null),
            // Team-level: embedding tokens, requests, vectors and estimated cost
            // for the last 1/7/30 days, by provider and whose key paid. Same rule.
            loadWorkspaceEmbeddingUsage(id).catch((err) => {
                console.warn('[knowledge-health] embedding usage unavailable:', err instanceof Error ? err.message : err);
                return null;
            }),
        ]);
        return NextResponse.json({ health, voyageBudget, ingest, embeddingUsage });
    } catch (error) {
        console.error('Knowledge health error:', error);
        return NextResponse.json({ error: 'Failed to load knowledge health' }, { status: 500 });
    }
}
