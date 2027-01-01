import { describe, expect, it } from 'vitest';
import { renderChallengePage } from '../../src/server/challenge.js';

describe('Turnstile challenge page', () => {
  it('defines callbacks before the deferred Cloudflare script can render the widget', () => {
    const html = renderChallengePage({ siteKey: 'public-site-key', action: 'play' });
    const localScript = html.indexOf('<script src="/challenge.js" defer></script>');
    const cloudflareScript = html.indexOf('<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" defer></script>');
    expect(localScript).toBeGreaterThanOrEqual(0);
    expect(cloudflareScript).toBeGreaterThan(localScript);
    expect(html).not.toContain('api.js" async defer');
    expect(html).toContain('data-callback="bbTurnstileCallback"');
    expect(html).toContain('data-error-callback="bbTurnstileError"');
  });

  it('escapes injected values and does not include the protected game bundle', () => {
    const html = renderChallengePage({ siteKey: 'key"><script>alert(1)</script>', action: 'play&review' });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('key&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('data-action="play&amp;review"');
    expect(html).not.toContain('/assets/index-');
  });
});
