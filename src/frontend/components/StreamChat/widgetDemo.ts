import { useEffect, useMemo, useState } from 'react';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useStreamChatSettings } from './hooks/useStreamChatSettings';
import {
  useStreamChatFeed,
  type StreamChatFeed,
} from './hooks/useStreamChatFeed';
import { DEMO_MESSAGE_INTERVAL_MS, getDemoMessages } from './demoData';
import type { ChatMessage } from './types';

const useDemoStreamChatFeed = (): StreamChatFeed => {
  const { config } = useStreamChatSettings();
  const hasTwitch = !!config.twitch?.channel?.trim();
  const hasYoutube = !!config.youtube?.channel?.trim();
  const twitch = hasTwitch || !hasYoutube;
  const youtube = hasYoutube || !hasTwitch;
  const demoMessages = useMemo(
    () => getDemoMessages({ twitch, youtube }),
    [twitch, youtube]
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  useEffect(() => {
    const toMessage = (index: number): ChatMessage => ({
      ...demoMessages[index % demoMessages.length],
      id: crypto.randomUUID(),
      channel: '',
      timestamp: Date.now(),
    });
    setMessages(demoMessages.slice(0, 3).map((_, index) => toMessage(index)));
    if (!demoMessages.length) return;
    let next = 3;
    const interval = setInterval(() => {
      const message = toMessage(next++);
      setMessages((previous) => [...previous.slice(-19), message]);
    }, DEMO_MESSAGE_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [demoMessages]);

  return { messages };
};

export default defineWidgetDemo('streamchat', [
  demoValue(useStreamChatFeed, useDemoStreamChatFeed),
]);
