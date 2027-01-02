import { createContext } from 'react';
import type { ManufacturerLogoStyle } from '@irdashies/types';
export const ManufacturerLogoContext =
  createContext<ManufacturerLogoStyle>('colour');
