import { IncomingMessage } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';

export interface BrowserClientInfo {
  clientVersion: string;
  connected: boolean;
  allowLlmSave: boolean;
  deviceName: string | null;
}

export interface IBridgeClient {
  isConnected(): boolean;
  getClientInfo(): BrowserClientInfo | null;
  call<T = unknown>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T>;
}

export interface BridgeServerOptions {
  port?: number;
  host?: string;
  allowLan?: boolean;
  authToken?: string;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number.parseInt(p, 10) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;

  const [a, b] = nums;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function isAllowedOrigin(origin: string | undefined, allowLan = false): boolean {
  if (!origin) return true; // Non-browser local clients (tests/tools)
  let parsed: URL;
  try {
    parsed = new URL(origin.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') {
    return true;
  }

  if (allowLan) {
    if (host.endsWith('.local') || isPrivateIpv4(host)) {
      return true;
    }
  }

  return false;
}

/** @deprecated Use `isAllowedOrigin(origin, allowLan)` */
export function isAllowedLocalOrigin(origin: string | undefined): boolean {
  return isAllowedOrigin(origin, false);
}

export function extractRequestToken(req: Pick<IncomingMessage, 'headers' | 'url'>): string | null {
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match && match[1]) {
      return match[1].trim();
    }
  }

  if (typeof req.url === 'string') {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const token = parsed.searchParams.get('token');
      if (token) return token;
    } catch {
      // ignore malformed URL
    }
  }

  return null;
}

export function isValidToken(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export class Crush80BridgeServer implements IBridgeClient {
  private wss: WebSocketServer | null = null;
  private activeSocket: WebSocket | null = null;
  private clientInfo: BrowserClientInfo | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private boundPort: number;
  private readonly host: string;
  private readonly allowLan: boolean;
  private readonly authToken?: string;

  public constructor(portOrOptions: number | BridgeServerOptions = 18080, host = '127.0.0.1') {
    if (typeof portOrOptions === 'number') {
      this.boundPort = portOrOptions;
      this.host = host;
      this.allowLan = host !== '127.0.0.1' && host !== 'localhost';
      this.authToken = undefined;
    } else {
      this.boundPort = portOrOptions.port ?? 18080;
      this.host = portOrOptions.host ?? (portOrOptions.allowLan ? '0.0.0.0' : '127.0.0.1');
      this.allowLan = Boolean(
        portOrOptions.allowLan || (this.host !== '127.0.0.1' && this.host !== 'localhost')
      );
      this.authToken = portOrOptions.authToken || undefined;
    }
  }

  public get port(): number {
    return this.boundPort;
  }

  public start(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = new WebSocketServer({
        host: this.host,
        port: this.boundPort,
      });

      const onStartupError = (err: Error) => {
        server.off('listening', onListening);
        reject(err);
      };

      const onListening = () => {
        server.off('error', onStartupError);
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          this.boundPort = addr.port;
        }
        this.wss = server;
        resolve(this.boundPort);
      };

      server.once('error', onStartupError);
      server.once('listening', onListening);

      server.on('connection', (socket: WebSocket, req: IncomingMessage) => {
        const origin = req.headers.origin;
        if (!isAllowedOrigin(origin, this.allowLan)) {
          socket.close(1008, 'Untrusted origin');
          return;
        }

        if (this.authToken && !isValidToken(extractRequestToken(req), this.authToken)) {
          socket.close(1008, 'Invalid or missing bridge token');
          return;
        }

        if (this.activeSocket && this.activeSocket !== socket) {
          this.activeSocket.close(1000, 'Replaced by newer Crush80 Studio session');
        }

        this.activeSocket = socket;
        this.clientInfo = {
          clientVersion: 'unknown',
          connected: false,
          allowLlmSave: false,
          deviceName: null,
        };

        socket.on('message', (data) => {
          this.handleMessage(socket, data.toString());
        });

        socket.on('close', () => {
          if (this.activeSocket === socket) {
            this.activeSocket = null;
            this.clientInfo = null;
            this.rejectAllPending('Crush80 Studio browser tab disconnected.');
          }
        });
      });
    });
  }

  public async stop(): Promise<void> {
    this.rejectAllPending('Bridge server stopped.');
    if (this.activeSocket) {
      this.activeSocket.close();
      this.activeSocket = null;
    }
    if (this.wss) {
      const server = this.wss;
      this.wss = null;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  public isConnected(): boolean {
    return this.activeSocket !== null && this.activeSocket.readyState === WebSocket.OPEN;
  }

  public getClientInfo(): BrowserClientInfo | null {
    return this.clientInfo;
  }

  public call<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15000
  ): Promise<T> {
    if (!this.isConnected() || !this.activeSocket) {
      return Promise.reject(
        new Error(
          `Crush80 Studio browser tab is not connected to ws://${this.host}:${this.boundPort}. ` +
            'Open Crush80 Studio in Chrome/Edge, connect your keyboard, and click MCP -> Enable.'
        )
      );
    }

    const id = randomUUID();
    const payload = JSON.stringify({
      type: 'request',
      id,
      method,
      params,
    });

    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for Crush80 Studio response to "${method}".`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      this.activeSocket!.send(payload, (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  private handleMessage(socket: WebSocket, raw: string): void {
    if (socket !== this.activeSocket) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'hello') {
      this.clientInfo = {
        clientVersion: String(msg.clientVersion ?? 'unknown'),
        connected: Boolean(msg.connected),
        allowLlmSave: Boolean(msg.allowLlmSave),
        deviceName: typeof msg.deviceName === 'string' ? msg.deviceName : null,
      };
      return;
    }

    if (msg.type === 'response' && typeof msg.id === 'string') {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      clearTimeout(pending.timer);

      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        pending.reject(new Error(typeof msg.error === 'string' ? msg.error : 'Browser action failed'));
      }
    }
  }

  private rejectAllPending(reason: string): void {
    for (const [id, item] of this.pending.entries()) {
      clearTimeout(item.timer);
      item.reject(new Error(reason));
      this.pending.delete(id);
    }
  }
}
