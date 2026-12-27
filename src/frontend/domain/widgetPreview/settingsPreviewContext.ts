import { createContext, type Dispatch, type SetStateAction } from 'react';

/** Selected desktop widget; standalone stories and the site use inline previews. */
export const SettingsPreviewContext = createContext<string | undefined>(
  undefined
);

/** Session-only panel width override. Undefined lets the layout size the preview. */
export const SettingsPreviewPanelContext = createContext<
  [number | undefined, Dispatch<SetStateAction<number | undefined>>] | undefined
>(undefined);
