import React, { createContext, useContext, useEffect, useState } from 'react';
import './theme.css';

// Light/dark theme (from PrintFlow). Remembered per screen; until chosen, follows the device setting.
const KEY = 'nuyuflow.theme';
const ThemeContext = createContext({ theme: 'light', setTheme: () => {} });
export const useTheme = () => useContext(ThemeContext);

function initial() {
  try { const t = localStorage.getItem(KEY); if (t === 'light' || t === 'dark') return t; } catch {}
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(initial);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const setTheme = (t) => { try { localStorage.setItem(KEY, t); } catch {} setThemeState(t); };
  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}

// Chart colours (SVG attributes can't use CSS variables reliably, so pass real colours).
export function chartColours(theme) {
  return theme === 'dark'
    ? { line: '#6b8cff', bar: '#3ecf8e', grid: '#262b36', axis: '#9aa2b1', tooltipBg: '#14171e', tooltipBorder: '#262b36', ink: '#e9ecf2' }
    : { line: '#2f5bff', bar: '#12895a', grid: '#eceef2', axis: '#6b7280', tooltipBg: '#ffffff', tooltipBorder: '#e8eaee', ink: '#1d2433' };
}

export function ThemeSwitch() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="pf-theme" role="group" aria-label="Light or dark">
      <button className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')} title="Light" aria-label="Light">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
      </button>
      <button className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')} title="Dark" aria-label="Dark">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
      </button>
    </div>
  );
}
