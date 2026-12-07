import { useLapTraceStore } from '@irdashies/context';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

const useLiveReferenceLap = () => useLapTraceStore((s) => s.referenceLap);

export const useReferenceLap = demoable(useLiveReferenceLap);
