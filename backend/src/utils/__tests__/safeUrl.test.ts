import { describe, it, expect } from 'vitest';
import { safeLink, sanitizeSocialLinks } from '../safeUrl';
import { safeReturnUrl } from '../../services/pawapay.service';

describe('safeLink', () => {
  it('garde les liens http(s) et les liens sans schéma', () => {
    for (const ok of ['https://linkedin.com/in/awa', 'http://monsite.com', 'HTTPS://X.COM/a', 'monsite.com/moi', 'www.site.ci', '@awa']) {
      expect(safeLink(ok), ok).toBe(ok);
    }
    expect(safeLink('  https://x.com/a  ')).toBe('https://x.com/a');
  });

  it('retire les schémas dangereux, même déguisés', () => {
    for (const bad of [
      'javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)', 'java\nscript:alert(1)',
      '\u0001javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'vbscript:msgbox(1)', 'file:///etc/passwd', 'blob:https://x.com/1',
    ]) {
      expect(safeLink(bad), JSON.stringify(bad)).toBe('');
    }
    for (const bad of [null, undefined, 42, {}, ['https://x.com'], 'x'.repeat(501)]) {
      expect(safeLink(bad)).toBe('');
    }
  });
});

describe('sanitizeSocialLinks', () => {
  it('nettoie un objet de liens en gardant sa forme', () => {
    expect(sanitizeSocialLinks({
      website: 'javascript:alert(1)', linkedin: 'https://linkedin.com/in/awa', twitter: '', instagram: null, extra: 3,
    })).toEqual({ website: '', linkedin: 'https://linkedin.com/in/awa', twitter: '', instagram: null, extra: 3 });
  });

  it('gère tableaux, valeurs absentes et formes imbriquées', () => {
    expect(sanitizeSocialLinks(undefined)).toBeUndefined();
    expect(sanitizeSocialLinks(null)).toBeNull();
    expect(sanitizeSocialLinks([])).toEqual([]);
    expect(sanitizeSocialLinks(['https://a.com', 'javascript:x'])).toEqual(['https://a.com', '']);
    expect(sanitizeSocialLinks([{ type: 'site', url: 'data:text/html,x' }])).toEqual([{ type: 'site', url: '' }]);
  });
});

describe('safeReturnUrl (retour après paiement Wave)', () => {
  const env = { ...process.env };
  const withEnv = (fn: () => void) => {
    process.env.FRONTEND_URL = 'https://www.africbourse.com';
    process.env.CORS_ORIGIN = 'https://www.africbourse.com, https://africbourse.com,http://localhost:5173';
    try { fn(); } finally { process.env = { ...env }; }
  };

  it('accepte nos propres sites', () => withEnv(() => {
    for (const ok of ['https://www.africbourse.com/paiement/retour', 'https://africbourse.com/paiement/retour?x=1', 'http://localhost:5173/paiement/retour']) {
      expect(safeReturnUrl(ok)).toBe(ok);
    }
  }));

  it('remplace tout le reste par le retour par défaut', () => withEnv(() => {
    for (const bad of [
      'https://evil.com/paiement/retour', 'https://www.africbourse.com.evil.com/x', 'https://www.africbourse.com@evil.com/x',
      'javascript:alert(1)', '//evil.com', '/paiement/retour', '', undefined, null, { href: 'x' }, 'http://www.africbourse.com/paiement/retour',
    ]) {
      expect(safeReturnUrl(bad), JSON.stringify(bad)).toMatch(/\/paiement\/retour$/);
      expect(safeReturnUrl(bad)).not.toContain('evil');
    }
  }));
});
