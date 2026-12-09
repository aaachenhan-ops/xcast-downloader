import React, { createContext, useContext, useMemo } from 'react';
import { AppLanguage } from '../../electron/types';

interface I18nContextValue {
  lang: AppLanguage;
  isEn: boolean;
  t: (zh: string, en: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'zh-CN',
  isEn: false,
  t: (zh) => zh,
});

export const I18nProvider: React.FC<{
  language: AppLanguage;
  children: React.ReactNode;
}> = ({ language, children }) => {
  const value = useMemo<I18nContextValue>(
    () => ({
      lang: language,
      isEn: language === 'en',
      t: (zh, en) => (language === 'en' ? en : zh),
    }),
    [language]
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
