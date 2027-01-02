import { lazyWidget } from '@irdashies/domain/lazyWidget';
import type { WidgetModule } from '@irdashies/domain';
export default {
  id: 'pitstrategy',
  component: lazyWidget(() => import('./PitStrategy')),
} satisfies WidgetModule;
