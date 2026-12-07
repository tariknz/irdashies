import { useEffect, useRef, useState } from 'react';
import { useStreamChatSettings } from './hooks/useStreamChatSettings';
import { useStreamChatFeed } from './hooks/useStreamChatFeed';
import { MessageWithEmotes } from './components/MessageWithEmotes';
import { MessageHeader } from './components/MessageHeader';
import { YoutubeMessage } from './components/YoutubeMessage';
import type { ChatMessage, ThirdPartyEmoteMap } from './types';

export interface StreamChatDisplayProps {
  background?: { opacity: number };
}

export interface ChatMessageListProps {
  messages: ChatMessage[];
  fontSize: number;
  background: { opacity: number };
  autoHide?: { enabled: boolean; intervalSeconds: number };
  thirdPartyEmotes?: ThirdPartyEmoteMap;
  showPlatformIcons?: boolean;
}

const FADE_DURATION_MS = 1000;

export const ChatMessageList = ({
  messages,
  fontSize,
  background,
  autoHide,
  thirdPartyEmotes,
  showPlatformIcons = false,
}: ChatMessageListProps) => {
  const [fadingIds, setFadingIds] = useState<Set<string>>(() => new Set());
  const [removedIds, setRemovedIds] = useState<Set<string>>(() => new Set());
  const timeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const removeTimeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  useEffect(() => {
    if (!autoHide?.enabled) {
      timeoutsRef.current.forEach(clearTimeout);
      timeoutsRef.current.clear();
      removeTimeoutsRef.current.forEach(clearTimeout);
      removeTimeoutsRef.current.clear();
      return;
    }

    messages.forEach((m) => {
      if (!timeoutsRef.current.has(m.id)) {
        // Count from when the message arrived, so a replayed snapshot does not
        // restart the interval for messages that already expired.
        const remainingMs = Math.max(
          0,
          autoHide.intervalSeconds * 1000 - (Date.now() - m.timestamp)
        );
        const t = setTimeout(() => {
          setFadingIds((prev) => new Set([...prev, m.id]));
          // Both timeout maps are cleared by the unmount effect below; this
          // rule only recognizes cleanup in the effect that creates the timer.
          const rt = setTimeout(() => {
            setRemovedIds((prev) => new Set([...prev, m.id]));
          }, FADE_DURATION_MS);
          removeTimeoutsRef.current.set(m.id, rt);
        }, remainingMs);
        timeoutsRef.current.set(m.id, t);
      }
    });

    const currentIds = new Set(messages.map((m) => m.id));
    timeoutsRef.current.forEach((t, id) => {
      if (!currentIds.has(id)) {
        clearTimeout(t);
        timeoutsRef.current.delete(id);
      }
    });
  }, [messages, autoHide?.enabled, autoHide?.intervalSeconds]);

  useEffect(() => {
    const timeouts = timeoutsRef.current;
    const removeTimeouts = removeTimeoutsRef.current;
    return () => {
      timeouts.forEach(clearTimeout);
      removeTimeouts.forEach(clearTimeout);
    };
  }, []);

  return (
    <div
      className="w-full h-full flex flex-col justify-end overflow-hidden bg-slate-800/[var(--bg-opacity)] rounded-sm px-3 py-2 text-white align-bottom border-0 transition-all duration-300"
      style={
        {
          '--bg-opacity': `${background.opacity}%`,
        } as React.CSSProperties
      }
    >
      {messages
        .filter((m) => !removedIds.has(m.id))
        .map((m) => {
          const fading = (autoHide?.enabled ?? false) && fadingIds.has(m.id);
          return (
            <div
              key={m.id}
              style={{
                marginBottom: 8,
                fontSize: `${fontSize}px`,
                opacity: fading ? 0 : 1,
                transition: fading
                  ? `opacity ${FADE_DURATION_MS}ms linear`
                  : undefined,
              }}
            >
              <MessageHeader
                platform={m.platform}
                badges={m.badges}
                showPlatformIcon={showPlatformIcons}
                fontSize={fontSize}
              />
              <strong
                style={{
                  color:
                    m.color ??
                    (m.platform === 'twitch' ? '#a970ff' : '#ffffff'),
                }}
              >
                {m.user}
              </strong>
              :{' '}
              {m.segments ? (
                <YoutubeMessage segments={m.segments} fontSize={fontSize} />
              ) : (
                <MessageWithEmotes
                  text={m.text}
                  emotes={m.emotes}
                  fontSize={fontSize}
                  thirdPartyEmotes={thirdPartyEmotes}
                />
              )}
            </div>
          );
        })}
    </div>
  );
};

export const StreamChat = ({
  background: backgroundProp,
}: StreamChatDisplayProps) => {
  const { config } = useStreamChatSettings();
  const feed = useStreamChatFeed();

  if (!feed) return null;

  return (
    <ChatMessageList
      messages={feed.messages}
      fontSize={config.display.fontSize}
      background={backgroundProp ?? config.display.background}
      autoHide={config.display.autoHide}
      thirdPartyEmotes={feed.thirdPartyEmotes}
      showPlatformIcons={config.display.showPlatformIcons}
    />
  );
};
