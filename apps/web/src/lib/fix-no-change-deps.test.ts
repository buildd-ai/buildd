import { describe, it, expect, mock } from 'bun:test';

mock.module('@buildd/core/db', () => ({ db: {} }));
mock.module('./pr-activity-comment', () => ({ appendPrActivity: async () => ({}), taskActivityUrl: (id: string) => `/app/tasks/${id}` }));

const { reviewFeedbackOf, noChangeBrief } = await import('./fix-no-change-deps');

describe('the next fix after one that made no change', () => {
  it('is told the review feedback once, not the earlier no-change notes stacked up', () => {
    const first = { failureContext: { summary: 'Rename the helper.', errorType: 'reviewer_request_changes' } };
    expect(reviewFeedbackOf(first)).toBe('Rename the helper.');
    const second = { failureContext: { reviewFeedback: 'Rename the helper.', summary: 'Rename the helper.\n\nFix 1 completed without pushing anything…' } };
    expect(reviewFeedbackOf(second)).toBe('Rename the helper.');
  });

  it('is told that the previous fix pushed nothing, and what it said', () => {
    const brief = noChangeBrief({ iteration: 1, startHeadSha: 'aaaaaaa1111111', summary: 'Salvaged the prior commit.' });
    expect(brief).toContain('Fix 1 completed without pushing anything');
    expect(brief).toContain('aaaaaaa');
    expect(brief).toContain('Salvaged the prior commit.');
    expect(brief).toContain('push it to the PR branch');
  });
});
