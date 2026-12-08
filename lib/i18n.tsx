'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

export type Locale='ru'|'kk'|'en';
const messages:Record<Locale,Record<string,string>>={
  "ru": {
    "auth.error": "Не удалось выполнить вход. Проверь подключение Supabase.",
    "auth.name": "Имя для команды",
    "auth.name.placeholder": "Как к тебе обращаться",
    "auth.email": "Электронная почта",
    "auth.password": "Пароль",
    "auth.wait": "Подождите…",
    "auth.create": "Создать аккаунт",
    "auth.login": "Войти",
    "language.name": "Язык",
    "language.ru": "Русский",
    "language.kk": "Қазақша",
    "language.en": "English"
  },
  "kk": {
    "auth.error": "Кіру орындалмады. Supabase байланысын тексер.",
    "auth.name": "Командадағы есім",
    "auth.name.placeholder": "Саған қалай жүгінеміз",
    "auth.email": "Электрондық пошта",
    "auth.password": "Құпиясөз",
    "auth.wait": "Күте тұр…",
    "auth.create": "Тіркелгі жасау",
    "auth.login": "Кіру",
    "language.name": "Тіл",
    "language.ru": "Русский",
    "language.kk": "Қазақша",
    "language.en": "English"
  },
  "en": {
    "auth.error": "Sign-in failed. Check the Supabase connection.",
    "auth.name": "Team name",
    "auth.name.placeholder": "How should we address you?",
    "auth.email": "Email",
    "auth.password": "Password",
    "auth.wait": "Please wait…",
    "auth.create": "Create account",
    "auth.login": "Sign in",
    "language.name": "Language",
    "language.ru": "Русский",
    "language.kk": "Қазақша",
    "language.en": "English"
  }
};
type LocaleContextValue={locale:Locale;setLocale:(locale:Locale)=>void;t:(key:string)=>string};
const LocaleContext=createContext<LocaleContextValue|null>(null);
export function LocaleProvider({children}:{children:ReactNode}){
  const [locale,setLocaleState]=useState<Locale>('ru');
  const [hydrated,setHydrated]=useState(false);
  useEffect(()=>{const saved=localStorage.getItem('trackline-locale');if(saved==='ru'||saved==='kk'||saved==='en')setLocaleState(saved);setHydrated(true)},[]);
  useEffect(()=>{document.documentElement.lang=locale;if(hydrated)localStorage.setItem('trackline-locale',locale)},[locale,hydrated]);
  const setLocale=(next:Locale)=>setLocaleState(next);
  const t=useCallback((key:string)=>messages[locale][key]||messages.ru[key]||key,[locale]);
  return <LocaleContext.Provider value={{locale,setLocale,t}}>{children}</LocaleContext.Provider>;
}
export function useI18n(){const context=useContext(LocaleContext);if(!context)throw new Error('useI18n must be used inside LocaleProvider');return context}
