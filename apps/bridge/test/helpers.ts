import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import type { JsonObject } from '@panda-hub/core';

export interface FakeDeviceServer {
  readonly host: string;
  readonly received: JsonObject[];
  close(): Promise<void>;
}

/** A local WebSocket server that behaves like a Panda device: snapshot on connect, records commands. */
export async function startFakeDevice(snapshot: JsonObject | null): Promise<FakeDeviceServer> {
  const server: Server = createServer();
  const sockets = new WebSocketServer({ server, path: '/ws' });
  const received: JsonObject[] = [];
  sockets.on('connection', (client) => {
    if (snapshot) client.send(JSON.stringify(snapshot));
    client.on('message', (data) => received.push(JSON.parse(data.toString()) as JsonObject));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    host: `127.0.0.1:${port}`,
    received,
    close: () =>
      new Promise((resolve) => {
        sockets.clients.forEach((client) => client.terminate());
        sockets.close();
        server.close(() => resolve());
      }),
  };
}

export async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
