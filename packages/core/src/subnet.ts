/** Which addresses to search when looking for devices on the home network. */

export function isPrivateIPv4(address: string): boolean {
  const parts = address.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [a, b] = parts.map(Number) as [number, number];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * Every address on the /24 around each private address given, without those addresses themselves.
 * Anything else is ignored, such as 169.254.x.x from a USB cable link, or no address at all.
 */
export function neighbours(addresses: readonly (string | null | undefined)[]): readonly string[] {
  const own = addresses.filter((address): address is string => typeof address === 'string' && isPrivateIPv4(address));
  const prefixes = [...new Set(own.map((address) => address.split('.').slice(0, 3).join('.')))];
  return prefixes
    .flatMap((prefix) => Array.from({ length: 254 }, (_, index) => `${prefix}.${index + 1}`))
    .filter((host) => !own.includes(host));
}
