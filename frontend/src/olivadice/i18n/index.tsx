import React from 'react';
import { standalone, type Account, type ReplyTool, type Setting } from '../api';
import { enUSBundle } from './en-US';
import { zhCNBundle, type LocaleBundle, type TranslationKey } from './zh-CN';
import { zhTWBundle } from './zh-TW';

export type Language = 'zh-CN' | 'zh-TW' | 'en-US';
export const LANGUAGES: readonly Language[] = ['zh-CN', 'zh-TW', 'en-US'];
export const LANGUAGE_META: Record<Language, { label: string; short: string }> = {
  'zh-CN': { label: '简体中文', short: '简' },
  'zh-TW': { label: '繁體中文', short: '繁' },
  'en-US': { label: 'English', short: 'EN' },
};

export type { TranslationKey };
export type TranslateParams = Record<string, string | number>;

export type I18nContextValue = {
  lang: Language;
  setLang: (next: Language) => void;
  locale: Language;
  t: (key: TranslationKey, params?: TranslateParams) => string;
  translateText: (raw: string) => string;
  translateSwitch: (item: Setting) => { section: string; label: string; description: string };
  translateReplyTool: (tool: ReplyTool) => { label: string; description: string };
  translateChanceDefaultLabel: (key: string, fallback: string) => string;
  translateAccountLabel: (account: Account) => string;
};

const BUNDLES: Record<Language, LocaleBundle> = {
  'zh-CN': zhCNBundle,
  'zh-TW': zhTWBundle,
  'en-US': enUSBundle,
};

const STORAGE_KEY = `olivadice-${standalone ? 'standalone' : 'official'}-lang`;

function hasOwn<T extends object>(record: T, key: string): key is Extract<keyof T, string> {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function readStoredLanguage(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY) as Language | null;
    return stored && LANGUAGES.includes(stored) ? stored : 'zh-CN';
  } catch {
    return 'zh-CN';
  }
}

function writeStoredLanguage(lang: Language) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* Official plugin frames may have an opaque origin. */
  }
}

const I18nContext = React.createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = React.useState<Language>(readStoredLanguage);

  const setLang = React.useCallback((next: Language) => {
    setLangState(LANGUAGES.includes(next) ? next : 'zh-CN');
  }, []);

  React.useEffect(() => {
    document.documentElement.lang = lang;
    document.title = 'OlivaDice WebUI';
    writeStoredLanguage(lang);
  }, [lang]);

  const bundle = BUNDLES[lang];

  const t = React.useCallback(
    (key: TranslationKey, params?: TranslateParams): string => {
      const template = bundle.messages[key];
      if (!params) return template;
      return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
        Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
      );
    },
    [bundle],
  );

  const translateText = React.useCallback(
    (raw: string): string => {
      if (!raw || lang === 'zh-CN') return raw;
      if (hasOwn(bundle.backendExact, raw)) return bundle.backendExact[raw];
      for (const entry of bundle.backendPatterns) {
        const match = raw.match(entry.pattern);
        if (match) return entry.render(match);
      }
      return raw;
    },
    [lang, bundle],
  );

  const translateSwitch = React.useCallback(
    (item: Setting) => {
      if (lang === 'zh-CN') {
        return {
          section: item.section,
          label: item.label,
          description: item.description,
        };
      }
      const section = hasOwn(bundle.switchSections, item.section)
        ? bundle.switchSections[item.section]
        : item.section;
      const label = hasOwn(bundle.switchLabels, item.key)
        ? bundle.switchLabels[item.key]
        : item.label;
      const description = hasOwn(bundle.switchNotes, item.key)
        ? bundle.switchNotes[item.key]
        : hasOwn(bundle.switchNotes, item.description)
          ? bundle.switchNotes[item.description]
          : item.description
            ? translateText(item.description)
            : '';
      return { section, label, description };
    },
    [lang, bundle, translateText],
  );

  const translateReplyTool = React.useCallback(
    (tool: ReplyTool) => {
      if (lang === 'zh-CN') return { label: tool.label, description: tool.description };
      if (hasOwn(bundle.replyTools, tool.id)) return bundle.replyTools[tool.id];
      return { label: tool.label, description: tool.description };
    },
    [lang, bundle],
  );

  const translateChanceDefaultLabel = React.useCallback(
    (key: string, fallback: string) => {
      if (lang === 'zh-CN') return fallback;
      return hasOwn(bundle.chanceDefaults, key) ? bundle.chanceDefaults[key] : fallback;
    },
    [lang, bundle],
  );

  const translateAccountLabel = React.useCallback(
    (account: Account) => {
      if (account.hash === 'unity') return t('shell.scope.global');
      const unknown = t('shell.account.unknownPlatform');
      const platform = account.platform === '未知平台' ? unknown : account.platform;
      if (platform && account.id) return `${platform} (${account.id})`;
      if (account.label === '未知平台') return unknown;
      if (account.label.startsWith('未知平台 (')) {
        return `${unknown} (${account.label.slice('未知平台 ('.length)}`;
      }
      if (account.label.startsWith('未知平台 · ')) {
        return `${unknown} (${account.label.slice('未知平台 · '.length)})`;
      }
      return account.label || account.hash;
    },
    [t],
  );

  const value = React.useMemo<I18nContextValue>(
    () => ({
      lang,
      setLang,
      locale: lang,
      t,
      translateText,
      translateSwitch,
      translateReplyTool,
      translateChanceDefaultLabel,
      translateAccountLabel,
    }),
    [
      lang,
      setLang,
      t,
      translateText,
      translateSwitch,
      translateReplyTool,
      translateChanceDefaultLabel,
      translateAccountLabel,
    ],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const context = React.useContext(I18nContext);
  if (!context) throw new Error('useI18n must be used within I18nProvider');
  return context;
}
