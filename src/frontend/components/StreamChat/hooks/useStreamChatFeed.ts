import { useMemo } from 'react';
import {
  useStreamChatEmotes,
  useStreamChatMessagesSnapshot,
} from '@irdashies/context';
import { normalizeStreamChatChannels } from '@irdashies/types';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import { useStreamChatSettings } from './useStreamChatSettings';
import type { ChatMessage, ThirdPartyEmoteMap } from '../types';

export interface StreamChatFeed {
  messages: ChatMessage[];
  thirdPartyEmotes?: ThirdPartyEmoteMap;
}

const useLiveStreamChatFeed = (): StreamChatFeed | null => {
  const settings = useStreamChatSettings();
  const active = settings.enabled;
  const snapshot = useStreamChatMessagesSnapshot(active);
  const emoteSets = useStreamChatEmotes(active);
  // The service follows every profile's channels, so this widget keeps only
  // what its own profile asks for.
  const channels = useMemo(
    () => normalizeStreamChatChannels(settings.config),
    [settings.config]
  );
  const messages = useMemo(
    () =>
      (snapshot?.messages ?? []).filter(
        (m) =>
          m.channel ===
          (m.platform === 'twitch' ? channels.twitch : channels.youtube)
      ),
    [snapshot, channels]
  );
  const thirdPartyEmotes = useMemo(
    () =>
      new Map([
        ...emoteSets.global,
        ...(channels.twitch
          ? (emoteSets.channels.get(channels.twitch) ?? [])
          : []),
      ]),
    [emoteSets, channels.twitch]
  );

  if (!active) return null;
  return { messages, thirdPartyEmotes };
};

export const useStreamChatFeed = demoable(useLiveStreamChatFeed);
