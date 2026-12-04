import { describe, expect, test } from 'bun:test';
import { pickHealthProbePort } from '../../src/updater';

/**
 * The probe used to boot the new build on a fixed `PORT + 1`. On a machine
 * where another program already held that port, the probe's `/health` poll
 * reached the other program, and the post-teardown "still answering" check
 * then read it as a leaked probe. Every update was rolled back, and the runner
 * stayed on old code with no hint that the cause was a port it never owned.
 */
describe('pickHealthProbePort', () => {
  test('skips the port above PORT when something else holds it', async () => {
    const squatter = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('not buildd') });
    try {
      const port = await pickHealthProbePort();
      expect(port).toBeGreaterThan(0);
      expect(port).not.toBe(squatter.port);
    } finally {
      squatter.stop(true);
    }
  });

  test('returns a port that can actually be bound on loopback', async () => {
    const port = await pickHealthProbePort();
    const server = Bun.serve({ hostname: '127.0.0.1', port, fetch: () => new Response('ok') });
    try {
      expect(server.port).toBe(port);
    } finally {
      server.stop(true);
    }
  });
});
