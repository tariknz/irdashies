import type { PitStrategyConfig } from '../../../types/pitStrategy';
import { usePitStrategy } from './usePitStrategy';
import { StrategyView } from './StrategyView';
export default function PitStrategy(props: Partial<PitStrategyConfig>) {
  const snapshot = usePitStrategy();
  return snapshot ? <StrategyView data={snapshot} {...props} /> : null;
}
