/** The web page each device serves itself, shown inside the app. */

/** Ports that carry an API instead of a page; the page, if there is one, is on port 80. */
const API_PORTS: readonly string[] = ['7125', '1883'];

/** http://<host>/ for a saved device address. A port is kept unless it belongs to Moonraker or MQTT. */
export function deviceWebUrl(host: string): string {
  const port = host.match(/:(\d+)$/)?.[1];
  const address = port !== undefined && API_PORTS.includes(port) ? host.slice(0, -(port.length + 1)) : host;
  return `http://${address}/`;
}

function authority(url: string): string | null {
  const match = /^http:\/\/([^/?#]+)/i.exec(url);
  return match?.[1]?.toLowerCase().replace(/:80$/, '') ?? null;
}

/** Does a link stay on the device's own page? Anything else opens in the browser instead. */
export function isDevicePage(url: string, pageUrl: string): boolean {
  const target = authority(url);
  return target !== null && target === authority(pageUrl);
}
