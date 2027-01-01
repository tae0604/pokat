import React from 'react';
import { CloudSun, Mail, Webhook } from 'lucide-react';
import type { OAuthProviderId, PluginId } from '../../shared/types';

import gmailSvg from '../assets/plugin-icons/gmail.svg';
import gcalendarSvg from '../assets/plugin-icons/gcalendar.svg';
import gdriveSvg from '../assets/plugin-icons/gdrive.svg';
import googleSvg from '../assets/plugin-icons/google.svg';
import outlookSvg from '../assets/plugin-icons/outlook.svg';
import microsoftSvg from '../assets/plugin-icons/microsoft.svg';
import slackSvg from '../assets/plugin-icons/slack.svg';
import notionSvg from '../assets/plugin-icons/notion.svg';
import telegramSvg from '../assets/plugin-icons/telegram.svg';
import githubSvg from '../assets/plugin-icons/github.svg';
import obsidianSvg from '../assets/plugin-icons/obsidian.svg';
import discordSvg from '../assets/plugin-icons/discord.svg';
import todoistSvg from '../assets/plugin-icons/todoist.svg';
import rssSvg from '../assets/plugin-icons/rss.svg';

interface PluginBrandIconProps {
  pluginId: PluginId;
  size?: number;
  className?: string;
}

const BRAND_SRC: Partial<Record<PluginId, { src: string; invertDark?: boolean; whitePlate?: boolean }>> = {
  email: { src: gmailSvg },
  calendar: { src: gcalendarSvg },
  gdrive: { src: gdriveSvg },
  outlook: { src: outlookSvg },
  discord: { src: discordSvg },
  slack: { src: slackSvg },
  notion: { src: notionSvg, whitePlate: true },
  telegram: { src: telegramSvg },
  github: { src: githubSvg, invertDark: true },
  todoist: { src: todoistSvg },
  obsidian: { src: obsidianSvg },
  rss: { src: rssSvg },
};

export const PluginBrandIcon: React.FC<PluginBrandIconProps> = ({
  pluginId,
  size = 30,
  className = '',
}) => {
  const brand = BRAND_SRC[pluginId];
  if (brand) {
    return (
      <img
        src={brand.src}
        alt=""
        aria-hidden="true"
        draggable={false}
        style={{ width: size, height: size }}
        className={`shrink-0 object-contain select-none ${
          brand.invertDark ? 'dark:invert' : ''
        } ${brand.whitePlate ? 'rounded-md bg-white p-[2px]' : ''} ${className}`}
      />
    );
  }

  const iconSize = Math.round(size * 0.68);
  if (pluginId === 'imap_mail') {
    return (
      <span
        style={{ width: size, height: size }}
        className={`inline-flex items-center justify-center rounded-lg bg-black/[0.04] dark:bg-white/[0.06] text-base-700 dark:text-base-200 shrink-0 ${className}`}
        aria-hidden="true"
      >
        <Mail size={iconSize} strokeWidth={1.75} />
      </span>
    );
  }
  if (pluginId === 'weather') {
    return (
      <span
        style={{ width: size, height: size }}
        className={`inline-flex items-center justify-center rounded-lg bg-black/[0.04] dark:bg-white/[0.06] text-base-700 dark:text-base-200 shrink-0 ${className}`}
        aria-hidden="true"
      >
        <CloudSun size={iconSize} strokeWidth={1.75} />
      </span>
    );
  }
  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex items-center justify-center rounded-lg bg-black/[0.04] dark:bg-white/[0.06] text-base-700 dark:text-base-200 shrink-0 ${className}`}
      aria-hidden="true"
    >
      <Webhook size={iconSize} strokeWidth={1.75} />
    </span>
  );
};

export const ProviderBadgeIcon: React.FC<{ provider: OAuthProviderId; size?: number }> = ({
  provider,
  size = 18,
}) => {
  const map: Record<OAuthProviderId, { src: string; invertDark?: boolean; whitePlate?: boolean }> = {
    google: { src: googleSvg },
    microsoft: { src: microsoftSvg },
    github: { src: githubSvg, invertDark: true },
    discord: { src: discordSvg },
    slack: { src: slackSvg },
    notion: { src: notionSvg, whitePlate: true },
    todoist: { src: todoistSvg },
  };
  const entry = map[provider];
  return (
    <img
      src={entry.src}
      alt=""
      aria-hidden="true"
      draggable={false}
      style={{ width: size, height: size }}
      className={`shrink-0 object-contain select-none ${
        entry.invertDark ? 'dark:invert' : ''
      } ${entry.whitePlate ? 'rounded-[3px] bg-white p-[1px]' : ''}`}
    />
  );
};
