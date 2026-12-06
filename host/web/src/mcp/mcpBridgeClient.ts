import {
  BridgeHelloMessage,
  BridgeMethod,
  BridgeRequestMessage,
  BridgeResponseMessage,
} from './bridgeProtocol';

export type BridgeConnectionStatus = 'off' | 'connecting' | 'connected' | 'error';

export interface BridgeClientCallbacks {
  onStatusChange: (status: BridgeConnectionStatus, error?: string) => void;
  onRequest: (method: BridgeMethod, params: Record<string, unknown>) => Promise<unknown>;
  getHelloPayload: () => Omit<BridgeHelloMessage, 'type'>;
}

export function buildAuthenticatedBridgeUrl(baseUrl: string, token?: string): string {
  const cleanUrl = baseUrl.trim();
  const cleanToken = token?.trim();
  if (!cleanToken) return cleanUrl;

  try {
    const parsed = new URL(cleanUrl);
    parsed.searchParams.set('token', cleanToken);
    return parsed.toString();
  } catch {
    const sep = cleanUrl.includes('?') ? '&' : '?';
    return `${cleanUrl}${sep}token=${encodeURIComponent(cleanToken)}`;
  }
}

export class McpBridgeClient {
  private ws: WebSocket | null = null;
  private url = '';
  private active = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectDelayMs = 1500;
  private readonly callbacks: BridgeClientCallbacks;

  public constructor(callbacks: BridgeClientCallbacks) {
    this.callbacks = callbacks;
  }

  public connect(url: string, token?: string): void {
    this.url = buildAuthenticatedBridgeUrl(url, token);
    this.active = true;
    this.reconnectDelayMs = 1500;
    this.clearReconnect();
    this.openSocket();
  }

  public disconnect(): void {
    this.active = false;
    this.clearReconnect();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.close();
      this.ws = null;
    }
    this.callbacks.onStatusChange('off');
  }

  public sendHello(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const hello: BridgeHelloMessage = {
      type: 'hello',
      ...this.callbacks.getHelloPayload(),
    };
    this.ws.send(JSON.stringify(hello));
  }

  private openSocket(): void {
    if (!this.active) return;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }

    this.callbacks.onStatusChange('connecting');
    try {
      const socket = new WebSocket(this.url);
      this.ws = socket;

      socket.onopen = () => {
        if (!this.active) {
          socket.close();
          return;
        }
        this.reconnectDelayMs = 1500;
        this.callbacks.onStatusChange('connected');
        this.sendHello();
      };

      socket.onmessage = (event) => {
        void this.handleMessage(socket, String(event.data));
      };

      socket.onerror = () => {
        if (!this.active) return;
        this.callbacks.onStatusChange('error', 'Unable to reach MCP bridge server.');
      };

      socket.onclose = (ev) => {
        if (this.ws === socket) {
          this.ws = null;
        }
        if (!this.active) return;
        if (ev.code === 1008) {
          this.callbacks.onStatusChange(
            'error',
            ev.reason || 'Connection rejected (check LAN origin or bridge token).'
          );
        } else {
          this.callbacks.onStatusChange('connecting');
        }
        this.scheduleReconnect();
      };
    } catch (err) {
      this.callbacks.onStatusChange(
        'error',
        err instanceof Error ? err.message : 'Invalid WebSocket URL'
      );
      this.scheduleReconnect();
    }
  }

  private async handleMessage(socket: WebSocket, raw: string): Promise<void> {
    let msg: BridgeRequestMessage;
    try {
      msg = JSON.parse(raw) as BridgeRequestMessage;
    } catch {
      return;
    }

    if (!msg || msg.type !== 'request' || typeof msg.id !== 'string' || !msg.method) {
      return;
    }

    let response: BridgeResponseMessage;
    try {
      const data = await this.callbacks.onRequest(msg.method, msg.params ?? {});
      response = { type: 'response', id: msg.id, ok: true, data };
    } catch (err) {
      response = {
        type: 'response',
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(response));
    }
  }

  private scheduleReconnect(): void {
    this.clearReconnect();
    if (!this.active) return;
    this.reconnectTimer = setTimeout(() => {
      this.openSocket();
    }, this.reconnectDelayMs);
    this.reconnectDelayMs = Math.min(5000, Math.round(this.reconnectDelayMs * 1.5));
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
