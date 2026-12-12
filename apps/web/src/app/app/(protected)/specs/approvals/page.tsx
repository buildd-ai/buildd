import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth-helpers';
import { approvalInboxView, type InboxRow } from '@/lib/specs/approval-inbox-view';
import { SPEC_APPROVAL_INBOX_PATH, SPEC_REVIEW_ALL_PATH } from '@/lib/specs/approval-inbox';
import { inboxShownCount, INBOX_PAGE_SIZE } from '@/lib/specs/approval-inbox-paging';
import { rowRevisionLine } from '@/lib/specs/approval-row-line';
import SpecIntentQuestions from '@/components/SpecIntentQuestions';
import { listOpenIntentQuestions } from '@/lib/specs/intent-check';
import SpecApprovalRequest from '@/components/SpecApprovalRequest';
import SpecShippedLine from '@/components/SpecShippedLine';
import SpecAbsorbedLine from '@/components/SpecAbsorbedLine';
import Card from '@/components/ui/Card';
import SpecQuestion from '@/components/SpecQuestion';
import Chip from '@/components/ui/Chip';
import Disclosure from '@/components/ui/Disclosure';
import Lede from '@/components/ui/Lede';

export const dynamic = 'force-dynamic';

/**
 * Awaiting your approval (Living Spec b7fc9316 R-1 to R-6): every spec
 * revision waiting on the signed-in person, one row each. A row opens onto
 * what the confirm page shows and carries its own Approve, pinned to the
 * revision, version and content hash rendered here. Approving several at once
 * is the Review all page (R-24), linked from here, where each still goes
 * under its own request.
 */
export default async function SpecApprovalsPage({ searchParams }: { searchParams?: Promise<{ shown?: string | string[] }> }) {
  const user = await getCurrentUser();
  if (!user) redirect(`/app/auth/signin?callbackUrl=${encodeURIComponent(SPEC_APPROVAL_INBOX_PATH)}`);
  const [allRows, questions] = await Promise.all([approvalInboxView(user.id), listOpenIntentQuestions(user.id)]);
  const n = allRows.length;
  // Bounded first screen: judgement rows sort first, so the page shows those before low-risk ones.
  const shown = inboxShownCount((await searchParams)?.shown, n);
  const rows = allRows.slice(0, shown);
  const remaining = n - shown;
  // Judgement first, low-risk grouped after (approvalInboxView sorts them); low-risk never auto-approves.
  const judgement = rows.filter((r) => r.risk.level === 'judgement');
  const lowRisk = rows.filter((r) => r.risk.level !== 'judgement');
  return (
    <main className="px-4 pt-[4.5rem] pb-24 md:px-8 md:pt-8 md:pb-10">
      <div className="flex max-w-3xl flex-col gap-4">
        <h1 className="text-heading font-semibold text-text-primary">Awaiting your approval</h1>
        <Lede className="max-w-none!">
          <span data-testid="spec-approvals-lede">
            {n === 0
              ? (questions.length ? 'Only questions wait for you.' : 'Nothing waits for your approval.')
              : `${n} spec ${n === 1 ? 'revision waits' : 'revisions wait'} for you. Read each one and approve it on its own.`}
            {n > 1 ? (
              <>
                {' '}
                <Link href={SPEC_REVIEW_ALL_PATH} className="text-accent-text underline-offset-2 hover:underline" data-testid="spec-approvals-review-all">Review all on one page</Link>
              </>
            ) : null}
          </span>
        </Lede>
        <SpecIntentQuestions questions={questions} />
        {judgement.length > 0 ? (
          <ul className="flex flex-col gap-3" data-testid="spec-approvals-list">
            {judgement.map((r) => <li key={r.specId}><InboxRowCard row={r} open={n === 1} /></li>)}
          </ul>
        ) : null}
        {lowRisk.length > 0 ? (
          <div data-testid="spec-approvals-low-risk">
            <Disclosure summary={`${lowRisk.length} low-risk ${lowRisk.length === 1 ? 'revision' : 'revisions'}: wording and notes only`} defaultOpen={judgement.length === 0}>
              <p className="pt-2 text-meta text-text-muted">No criterion, credential, permission or approval wording changed. Each still needs its own Approve.</p>
              <ul className="flex flex-col gap-3 pt-3">
                {lowRisk.map((r) => <li key={r.specId}><InboxRowCard row={r} open={n === 1} /></li>)}
              </ul>
            </Disclosure>
          </div>
        ) : null}
        {remaining > 0 ? (
          <div className="flex flex-col items-start gap-1" data-testid="spec-approvals-show-more">
            <p className="text-meta text-text-muted">Showing {shown} of {n}.</p>
            <Link
              href={`${SPEC_APPROVAL_INBOX_PATH}?shown=${shown + INBOX_PAGE_SIZE * 2}`}
              scroll={false}
              className="inline-flex min-h-11 items-center text-body text-accent-text underline-offset-2 hover:underline md:min-h-0"
            >
              Show {Math.min(remaining, INBOX_PAGE_SIZE * 2)} more
            </Link>
          </div>
        ) : null}
      </div>
    </main>
  );
}

function InboxRowCard({ row, open }: { row: InboxRow; open: boolean }) {
  const view = row.view;
  const gate = view?.state === 'ready' ? view.gate : null;
  return (
    <Card className="flex flex-col gap-2" data-testid="spec-approvals-row" data-spec-id={row.specId}>
      <Link href={`/app/specs/${encodeURIComponent(row.specId)}`} className="inline-flex min-h-11 items-center self-start text-title font-semibold text-text-primary underline-offset-2 hover:underline [overflow-wrap:anywhere] md:min-h-0">
        {row.title}
      </Link>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="spec-approvals-badges">
        <Chip tone={row.risk.level === 'judgement' ? 'warning' : 'muted'} data-testid="spec-approvals-risk" data-risk={row.risk.level}>
          {row.risk.level === 'judgement' ? 'needs judgement' : 'low-risk'}
        </Chip>
        {gate ? (
          <Chip tone={gate.passed ? (gate.warnings.length ? 'warning' : 'success') : 'error'} data-testid="spec-approvals-gate">
            {gate.passed ? (gate.warnings.length ? 'gate passed, warnings' : 'gate passed') : 'gate refused'}
          </Chip>
        ) : null}
      </div>
      {row.question ? <SpecQuestion question={row.question} /> : null}
      <p className="text-meta text-text-muted [overflow-wrap:anywhere]" data-testid="spec-approvals-line">
        {row.workspaceName} · {rowRevisionLine(row)} · by {row.author}
      </p>
      {row.risk.level === 'judgement' && row.risk.reasons.length ? (
        <p className="text-meta text-text-secondary [overflow-wrap:anywhere]" data-testid="spec-approvals-risk-reasons">{row.risk.reasons.join(' · ')}</p>
      ) : null}
      {row.coverage ? <p className="text-meta text-text-muted [overflow-wrap:anywhere]" data-testid="spec-approvals-coverage">{row.coverage}</p> : null}
      {row.changeSummary ? <p className="text-body text-text-primary [overflow-wrap:anywhere]">{row.changeSummary}</p> : null}
      <SpecAbsorbedLine absorbs={row.absorbs} />
      <SpecShippedLine shipped={row.shipped} />
      {view ? (
        <Disclosure summary={`Review revision ${row.headRevision}`} defaultOpen={open}>
          <div className="pt-2">
            <SpecApprovalRequest specId={row.specId} view={view} showTitle={false} />
          </div>
        </Disclosure>
      ) : (
        <Link href={`/app/specs/${encodeURIComponent(row.specId)}`} className="inline-flex min-h-11 items-center text-body text-accent-text underline-offset-2 hover:underline md:min-h-0">
          Open the spec to review it
        </Link>
      )}
    </Card>
  );
}
