import {
  requestedChannelRate,
  type ChannelBridge,
  type ChannelName,
  type ChannelPayloads,
} from '../types/channels/channel';

interface Consumer {
  callback: (payload: never) => void;
  rateHz?: number;
}

export class ChannelSubscriptions implements ChannelBridge {
  private readonly channels = new Map<ChannelName, Set<Consumer>>();

  constructor(
    private readonly start: (channel: ChannelName, rateHz?: number) => void,
    private readonly stop: (channel: ChannelName) => void
  ) {}

  subscribe<K extends ChannelName>(
    channel: K,
    callback: (payload: ChannelPayloads[K]) => void,
    rateHz?: number
  ): () => void {
    const consumers = this.channels.get(channel) ?? new Set<Consumer>();
    const first = consumers.size === 0;
    const previousRate = requestedChannelRate(channel, consumers);
    const consumer = { callback: callback as Consumer['callback'], rateHz };
    consumers.add(consumer);
    this.channels.set(channel, consumers);
    const rate = requestedChannelRate(channel, consumers);
    try {
      if (first || rate !== previousRate) this.start(channel, rate);
    } catch (error) {
      consumers.delete(consumer);
      if (!consumers.size) this.channels.delete(channel);
      throw error;
    }

    return () => {
      if (this.channels.get(channel) !== consumers || !consumers.has(consumer))
        return;
      const before = requestedChannelRate(channel, consumers);
      consumers.delete(consumer);
      if (!consumers.size) {
        this.channels.delete(channel);
        this.stop(channel);
        return;
      }
      const after = requestedChannelRate(channel, consumers);
      if (before !== after) this.start(channel, after);
    };
  }

  deliver<K extends ChannelName>(
    channel: K,
    payload: ChannelPayloads[K]
  ): void {
    this.channels
      .get(channel)
      ?.forEach(({ callback }) => callback(payload as never));
  }

  has(channel: ChannelName): boolean {
    return this.channels.has(channel);
  }

  reconnect(): void {
    for (const [channel, consumers] of this.channels) {
      this.start(channel, requestedChannelRate(channel, consumers));
    }
  }

  clear(): void {
    this.channels.clear();
  }
}
