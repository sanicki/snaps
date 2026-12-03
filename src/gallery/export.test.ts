import { describe, expect, it } from 'vitest';
import { exportFileName, formatBytes, isIOS } from './export.ts';

describe('export helpers', () => {
  it('names files from the brand and the date', () => {
    expect(exportFileName(new Date(2026, 11, 2, 14, 30, 5), 'png')).toBe('snaps-20261202-143005.png');
    expect(exportFileName(new Date(2026, 0, 9, 8, 7, 6), 'jpeg')).toBe('snaps-20260109-080706.jpg');
  });

  it('formats byte counts', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(12 * 1024 * 1024)).toBe('12 MB');
    expect(formatBytes(undefined)).toBe('unknown');
  });

  it('detects iPhone and iPad, including iPadOS desktop mode', () => {
    expect(isIOS({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 })).toBe(false);
    expect(isIOS({ userAgent: 'Mozilla/5.0 (Linux; Android 10; K)', maxTouchPoints: 5 })).toBe(false);
  });
});
