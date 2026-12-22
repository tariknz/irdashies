import {
  useEffect,
  useEffectEvent,
  useMemo,
  useSyncExternalStore,
} from 'react';
import type {
  ChannelBridge,
  ChannelName,
  ChannelPayloads,
} from '@irdashies/types';
import {
  getChannelSnapshotStore,
  type ChannelEquality,
  type ChannelSelector,
} from './ChannelSnapshotStore';
import { useWidgetChannelRate } from '../../widgetRuntime';

const emptyBridge: ChannelBridge = { subscribe: () => () => undefined };

export interface ChannelSelectorOptions<Selected> {
  rateHz?: number;
  /** Change the delivery rate while keeping the selection and its last snapshot. */
  rateHzForSelection?: (selected: Selected | undefined) => number | undefined;
  bridge?: ChannelBridge;
  enabled?: boolean;
  equality?: ChannelEquality<Selected>;
}

export const useChannelSelector = <K extends ChannelName, Selected>(
  channel: K,
  selector: ChannelSelector<K, Selected>,
  options: ChannelSelectorOptions<Selected> = {}
): Selected | undefined => {
  const configuredRateHz = useWidgetChannelRate(channel);
  const effectiveRateHz = options.rateHz ?? configuredRateHz;
  const effectiveBridge = options.bridge ?? window.channelBridge ?? emptyBridge;
  const enabled = options.enabled ?? true;
  const equality = options.equality ?? Object.is;
  const store = useMemo(
    () => getChannelSnapshotStore(channel, effectiveBridge),
    [channel, effectiveBridge]
  );
  const selection = useMemo(
    () => store.createSelection(selector, equality, effectiveRateHz, enabled),
    // Selector/equality references are updated below without replacing the
    // subscription. Inline selectors therefore do not churn bridge demand.
    // eslint-disable-next-line @eslint-react/exhaustive-deps
    [store, effectiveRateHz, enabled]
  );
  selection.updateSelector(selector, equality);
  const selected = useSyncExternalStore(
    selection.subscribe,
    selection.getSnapshot
  );
  const requestedRateHz =
    options.rateHzForSelection?.(selected) ?? effectiveRateHz;
  useEffect(() => {
    selection.setRateHz(requestedRateHz);
  }, [selection, requestedRateHz]);
  return selected;
};

export const useChannelListener = <K extends ChannelName, Selected>(
  channel: K,
  selector: ChannelSelector<K, Selected>,
  listener: (selected: Selected) => void,
  options: ChannelSelectorOptions<Selected> = {}
): void => {
  const configuredRateHz = useWidgetChannelRate(channel);
  const effectiveRateHz = options.rateHz ?? configuredRateHz;
  const effectiveBridge = options.bridge ?? window.channelBridge ?? emptyBridge;
  const enabled = options.enabled ?? true;
  const select = useEffectEvent(selector);
  const isEqual = useEffectEvent(options.equality ?? Object.is);
  const notify = useEffectEvent(listener);
  useEffect(() => {
    const selection = getChannelSnapshotStore(
      channel,
      effectiveBridge
    ).createSelection(
      (snapshot: ChannelPayloads[K]) => select(snapshot),
      (previous: Selected, next: Selected) => isEqual(previous, next),
      effectiveRateHz,
      enabled
    );
    return selection.subscribe(() =>
      notify(selection.getSnapshot() as Selected)
    );
  }, [channel, effectiveBridge, effectiveRateHz, enabled]);
};

const selectSnapshot = <Snapshot>(snapshot: Snapshot): Snapshot => snapshot;

export const useChannelSnapshot = <K extends ChannelName>(
  channel: K,
  rateHz?: number,
  bridge?: ChannelBridge,
  enabled = true
): ChannelPayloads[K] | undefined =>
  useChannelSelector(channel, selectSnapshot, {
    rateHz,
    bridge,
    enabled,
  });
