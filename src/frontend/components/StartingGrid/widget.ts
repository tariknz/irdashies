import { lazyWidget } from '@irdashies/domain/lazyWidget';
import type { WidgetModule } from '@irdashies/domain';
export default {
  id: 'startinggrid',
  component: lazyWidget(() =>
    import('./StartingGrid').then((m) => ({ default: m.StartingGrid }))
  ),
} satisfies WidgetModule;
