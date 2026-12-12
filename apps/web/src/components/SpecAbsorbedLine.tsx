import Link from 'next/link';
import type { AbsorbedSpec } from '@/lib/specs/approval-absorbed';

/**
 * The waiting specs a row absorbs (lib/specs/approval-absorbed.ts): named
 * under the row, not offered as separate decisions. Approving the row retires
 * them, unless unticked on its review.
 */
export default function SpecAbsorbedLine({ absorbs }: { absorbs: readonly AbsorbedSpec[] }) {
  if (!absorbs.length) return null;
  return (
    <p className="text-meta text-text-secondary [overflow-wrap:anywhere]" data-testid="spec-absorbed-line">
      Also covers {absorbs.length === 1 ? 'a spec that waits on its own' : `${absorbs.length} specs that wait on their own`}:{' '}
      {absorbs.map((a, i) => (
        <span key={a.specId}>
          {i ? ', ' : ''}
          <Link href={`/app/specs/${encodeURIComponent(a.specId)}`} className="underline underline-offset-2">{a.title}</Link>
        </span>
      ))}
      . Approving this retires {absorbs.length === 1 ? 'it' : 'them'}.
    </p>
  );
}
