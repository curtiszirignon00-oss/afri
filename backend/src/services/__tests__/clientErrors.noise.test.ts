// Bruit filtré à la réception des erreurs client : scripts injectés par les navigateurs
// intégrés aux applis, extensions… ; nos propres erreurs, elles, passent.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../config/database', () => ({ prisma: {} }));
vi.mock('../email.service', () => ({ sendEmail: vi.fn() }));
vi.mock('../../config/logger', () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log, default: log };
});

import { isNoise, sanitizeClientError } from '../clientErrors.service';

const input = (message: string, stack: string) =>
  sanitizeClientError({ kind: 'window', message, stack, route: '/news/x' })!;

describe('isNoise', () => {
  it("ignore l'erreur du navigateur intégré Facebook (iabjs://, « Java object is gone »)", () => {
    const e = input(
      'Error invoking postMessage: Java object is gone',
      'Error: Error invoking postMessage: Java object is gone\n    at sendDataToNative (iabjs://navigation_performance_logger_android:1:11722)\n    at sendJsBlockingTimeMessage (iabjs://navigation_performance_logger_android:1:16303)',
    );
    expect(isNoise(e)).toBe(true);
  });

  it('ignore une erreur venant d\'une extension', () => {
    expect(isNoise(input('x is undefined', 'TypeError\n    at f (chrome-extension://abc/content.js:1:2)'))).toBe(true);
  });

  it('garde nos propres erreurs', () => {
    expect(isNoise(input('Value is null', 'Error: Value is null\n    at g (https://www.africbourse.com/assets/index-D9r9j5rN.js:6:8290)'))).toBe(false);
  });
});
