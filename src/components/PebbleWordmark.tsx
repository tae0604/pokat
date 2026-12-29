import React from 'react';
import { formatModelDisplayName, normalizeModelId } from '../../shared/types';
import pebbleLiteLight from '../assets/pebble/pebble-lite-light.png';
import pebbleLiteDark from '../assets/pebble/pebble-lite-dark.png';
import pebbleProLight from '../assets/pebble/pebble-pro-light.png';
import pebbleProDark from '../assets/pebble/pebble-pro-dark.png';
import pebbleUltraLight from '../assets/pebble/pebble-ultra-light.png';
import pebbleUltraDark from '../assets/pebble/pebble-ultra-dark.png';

interface PebbleWordmarkAsset {
  light: string;
  dark: string;
  capRatio: number;
  botOverRatio: number;
  centerShift: number;
}

const PEBBLE_WORDMARK_ASSETS: Record<string, PebbleWordmarkAsset> = {
  'pebble-lite': {
    light: pebbleLiteLight,
    dark: pebbleLiteDark,
    capRatio: 152 / 168,
    botOverRatio: 3 / 168,
    centerShift: -0.055,
  },
  'pebble-pro': {
    light: pebbleProLight,
    dark: pebbleProDark,
    capRatio: 153 / 166,
    botOverRatio: 3 / 166,
    centerShift: -0.04,
  },
  'pebble-ultra': {
    light: pebbleUltraLight,
    dark: pebbleUltraDark,
    capRatio: 153 / 166,
    botOverRatio: 3 / 166,
    centerShift: -0.04,
  },
};

const CAP_HEIGHT_RATIO = 0.73;

export function isPebbleWordmarkModel(modelId: string): boolean {
  return Boolean(PEBBLE_WORDMARK_ASSETS[normalizeModelId(modelId)]);
}

interface PebbleModelWordmarkProps {
  modelId: string;
  fontSize?: number;
  align?: 'baseline' | 'center';
  className?: string;
  textClassName?: string;
}

export const PebbleModelWordmark: React.FC<PebbleModelWordmarkProps> = ({
  modelId,
  fontSize = 13,
  align = 'center',
  className = '',
  textClassName = '',
}) => {
  const norm = normalizeModelId(modelId);
  const assets = PEBBLE_WORDMARK_ASSETS[norm];
  const label = formatModelDisplayName(modelId);

  if (!assets) {
    return <span className={textClassName}>{label}</span>;
  }

  const targetCap = fontSize * CAP_HEIGHT_RATIO;
  const imgH = Math.round((targetCap / assets.capRatio) * 10) / 10;
  const shiftY = align === 'baseline' ? imgH * assets.botOverRatio : fontSize * assets.centerShift;

  const imgStyle: React.CSSProperties = {
    height: `${imgH}px`,
    width: 'auto',
    transform: `translateY(${shiftY.toFixed(2)}px)`,
  };

  if (align === 'baseline') {
    return (
      <>
        <img
          src={assets.light}
          alt={label}
          style={imgStyle}
          draggable={false}
          className={`inline-block dark:hidden object-contain select-none pointer-events-none shrink-0 ${className}`}
        />
        <img
          src={assets.dark}
          alt={label}
          style={imgStyle}
          draggable={false}
          className={`hidden dark:inline-block object-contain select-none pointer-events-none shrink-0 ${className}`}
        />
      </>
    );
  }

  return (
    <span className={`inline-flex items-center shrink-0 ${className}`}>
      <img
        src={assets.light}
        alt={label}
        style={imgStyle}
        draggable={false}
        className="block dark:hidden object-contain select-none pointer-events-none shrink-0"
      />
      <img
        src={assets.dark}
        alt={label}
        style={imgStyle}
        draggable={false}
        className="hidden dark:block object-contain select-none pointer-events-none shrink-0"
      />
    </span>
  );
};
