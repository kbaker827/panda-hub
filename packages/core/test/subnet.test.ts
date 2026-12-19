import { describe, expect, it } from 'vitest';
import { isPrivateIPv4, neighbours } from '../src/subnet';

describe('addresses to search', () => {
  it('searches the Wi-Fi network even when a USB link address comes with it', () => {
    const hosts = neighbours(['169.254.10.20', '192.168.4.20', '192.168.4.20', null, undefined, '0.0.0.0']);
    expect(hosts).toHaveLength(253);
    expect(hosts).toContain('192.168.4.50');
    expect(hosts).not.toContain('192.168.4.20');
  });

  it('has nothing to search without a home network address', () => {
    expect(neighbours(['169.254.10.20', null, '0.0.0.0', '100.64.1.2'])).toEqual([]);
  });

  it('knows private addresses', () => {
    expect(['10.0.0.1', '172.16.0.1', '172.31.9.9', '192.168.0.1'].every(isPrivateIPv4)).toBe(true);
    expect(['172.32.0.1', '8.8.8.8', '192.168.1', '192.168.1.999', 'PandaBreath.local'].some(isPrivateIPv4)).toBe(false);
  });
});
