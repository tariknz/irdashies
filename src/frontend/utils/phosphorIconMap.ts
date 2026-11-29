import * as PhosphorIcons from '@phosphor-icons/react';
import type { ElementType } from 'react';

export interface PhosphorIconEntry {
  name: string;
  component: ElementType;
}

// Enumerate all Phosphor icon components at module load time.
export const PHOSPHOR_ICON_ENTRIES: PhosphorIconEntry[] = Object.entries(
  PhosphorIcons as Record<string, unknown>
)
  .filter(
    ([k, v]) =>
      k.endsWith('Icon') &&
      k.length > 4 &&
      (typeof v === 'function' || (typeof v === 'object' && v !== null))
  )
  .map(([k, v]) => ({
    name: k.slice(0, -4),
    component: v as ElementType,
  }))
  .sort((a, b) => a.name.localeCompare(b.name));

// O(1) lookup by display name (e.g. "Car" → CarIcon component).
// Also handles the case where a caller passes "CarIcon" instead of "Car".
export const PHOSPHOR_ICON_MAP = new Map<string, ElementType>(
  PHOSPHOR_ICON_ENTRIES.map(({ name, component }) => [name, component])
);
