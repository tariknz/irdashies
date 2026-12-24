import {
  SlidersHorizontalIcon,
  UsersIcon,
  TagIcon,
  ScalesIcon,
  KeyboardIcon,
  WrenchIcon,
  InfoIcon,
  NewspaperIcon,
  ArrowClockwiseIcon,
  FlagCheckeredIcon,
  GearSixIcon,
  TrophyIcon,
} from '@phosphor-icons/react';
import type { Icon } from '@phosphor-icons/react';
import { WIDGET_MANIFESTS } from '@irdashies/types';
import type { WidgetCategory } from '@irdashies/types';
import type { Translate } from '@irdashies/i18n';

export interface MenuItem {
  to: string;
  path: string;
  /** A key of the settings translation file; `translateMenuItem` reads it. */
  label: string;
  /** A widget's name in English, which the menu's search finds as well. */
  englishLabel?: string;
  widgetType?: string;
  category?: WidgetCategory;
  icon?: Icon;
  hideInMenu?: boolean;
}

export const BROADCAST_SETTINGS_PAGE = '/settings/broadcast-settings';
export const LEAGUE_SETTINGS_PAGE = '/settings/league';

export const generalItems: MenuItem[] = [
  {
    to: '/settings/general',
    path: '/general',
    label: 'menu.item.general',
    icon: SlidersHorizontalIcon,
  },
  {
    to: '/settings/keybindings',
    path: '/keybindings',
    label: 'menu.item.keyBindings',
    icon: KeyboardIcon,
  },
  {
    to: BROADCAST_SETTINGS_PAGE,
    path: '/broadcast-settings',
    label: 'menu.item.broadcastSettings',
    icon: GearSixIcon,
  },
];

export const toolItems: MenuItem[] = [
  {
    to: '/settings/profiles',
    path: '/profiles',
    label: 'menu.item.profiles',
    icon: UsersIcon,
  },
  {
    to: '/settings/driver-tags',
    path: '/driver-tags',
    label: 'menu.item.driverTags',
    icon: TagIcon,
  },
  {
    to: '/settings/race-plan',
    path: '/race-plan',
    label: 'menu.item.racePlan',
    icon: FlagCheckeredIcon,
  },
  {
    to: LEAGUE_SETTINGS_PAGE,
    path: '/league',
    label: 'menu.item.league',
    icon: TrophyIcon,
  },
  {
    to: '/settings/car-setup',
    path: '/car-setup',
    label: 'menu.item.setupComparison',
    icon: ScalesIcon,
  },
];

/** In no order: the menu sorts the names in the language they are shown in. */
export const widgetItems: MenuItem[] = WIDGET_MANIFESTS.map(
  ({ id, name, menuLabel, category, hideInMenu }) => ({
    to: `/settings/${id}`,
    path: `/${id}`,
    label: `widget.${id}.${menuLabel === undefined ? 'name' : 'menuLabel'}`,
    englishLabel: menuLabel ?? name,
    widgetType: id,
    category,
    ...(hideInMenu && { hideInMenu }),
  })
);

/**
 * Whether the widget has a switch in the overlay list. Its settings page
 * omits its own switch when the menu provides one.
 */
export const menuHasToggle = (
  widgetType: string,
  dashboardWidgetIds: readonly string[]
): boolean =>
  dashboardWidgetIds.includes(widgetType) &&
  widgetItems.some(
    (item) => item.widgetType === widgetType && !item.hideInMenu
  );

export const bottomItems: MenuItem[] = [
  {
    to: '/settings/advanced',
    path: '/advanced',
    label: 'menu.item.advanced',
    icon: WrenchIcon,
  },
  {
    to: '/settings/updates',
    path: '/updates',
    label: 'menu.item.updates',
    icon: ArrowClockwiseIcon,
  },
  {
    to: '/settings/release-notes',
    path: '/release-notes',
    label: 'menu.item.releaseNotes',
    icon: NewspaperIcon,
  },
  {
    to: '/settings/about',
    path: '/about',
    label: 'menu.item.about',
    icon: InfoIcon,
  },
];

/** The item with its label in the language of `t`. */
export const translateMenuItem = (item: MenuItem, t: Translate): MenuItem => ({
  ...item,
  label: t(item.label),
});

/** The label for files and logs, which stay in English. */
export const widgetEnglishLabel = (widgetType: string): string =>
  widgetItems.find((item) => item.widgetType === widgetType)?.englishLabel ??
  widgetType;

/**
 * Friendly label for a widget given its type (falls back to the raw type when
 * the widget isn't in the settings menu).
 */
export function widgetLabel(widgetType: string, t: Translate): string {
  const item = widgetItems.find((item) => item.widgetType === widgetType);
  return item ? t(item.label) : widgetType;
}
