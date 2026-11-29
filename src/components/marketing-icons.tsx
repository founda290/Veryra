import type { SVGProps } from 'react';

export {
  IconScan,
  IconImage,
  IconLayers,
  IconSpark,
  IconSliders,
  IconCompare,
  IconExport,
  IconShield,
  IconChat,
  IconDevice,
  IconCode,
  IconGauge,
  IconLock,
} from './icons';

type P = SVGProps<SVGSVGElement> & { size?: number };

/** Directional arrow used in marketing CTAs. */
export function IconArrowless({ size = 16, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      <path d="M4 12h15M13 6l6 6-6 6" />
    </svg>
  );
}

/** Stacked browser engines — used where engine support is described. */
export function IconEngines({ size = 16, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      <circle cx="8" cy="8" r="5" />
      <circle cx="16" cy="16" r="5" />
      <path d="M11.5 4.5 4.5 11.5M19.5 12.5l-7 7" />
    </svg>
  );
}
