import { describe, expect, it } from 'vitest';
import { deviceWebUrl, isDevicePage } from '../src/webpage';

describe('device web pages', () => {
  it('finds the page for a device address', () => {
    expect(deviceWebUrl('192.168.1.40')).toBe('http://192.168.1.40/');
    expect(deviceWebUrl('pandabreath.local')).toBe('http://pandabreath.local/');
    expect(deviceWebUrl('127.0.0.1:18081')).toBe('http://127.0.0.1:18081/');
    expect(deviceWebUrl('192.168.1.50:7125')).toBe('http://192.168.1.50/');
    expect(deviceWebUrl('192.168.1.60:1883')).toBe('http://192.168.1.60/');
    expect(deviceWebUrl('[::1]:7125')).toBe('http://[::1]/');
  });

  it('keeps only the device itself inside the app', () => {
    const page = 'http://192.168.1.40/';
    expect(isDevicePage('http://192.168.1.40/settings?tab=1', page)).toBe(true);
    expect(isDevicePage('http://192.168.1.40:80/', page)).toBe(true);
    expect(isDevicePage('http://192.168.1.40:8080/', page)).toBe(false);
    expect(isDevicePage('http://192.168.1.40.evil.example/', page)).toBe(false);
    expect(isDevicePage('http://192.168.1.40@evil.example/', page)).toBe(false);
    expect(isDevicePage('https://example.com/', page)).toBe(false);
    expect(isDevicePage('javascript:alert(1)', page)).toBe(false);
  });
});
