import { useHeartRateSource } from './hooks/useHeartRateSource';
import { HeartRateEmbed } from './components/HeartRateEmbed';
import { HeartRateSample } from './HeartRateSample';

// Registered widget roots are plain function components (see WIDGET_MAP's type
// and the other widgets); they are not memo-wrapped.
export const HeartRate = () => {
  const source = useHeartRateSource();

  if (!source) return null;
  if (source.kind === 'sample') return <HeartRateSample bpm={source.bpm} />;

  return (
    <HeartRateEmbed deviceId={source.deviceId} widgetUrl={source.widgetUrl} />
  );
};
