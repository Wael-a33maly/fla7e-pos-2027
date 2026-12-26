import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { applyUiThemeToDocument, readCachedUiTheme } from './utils/themeEngine';

// Apply cached theme synchronously before first render to avoid any flash of unstyled colors
const initialTheme = readCachedUiTheme();
const storedDark = typeof localStorage !== 'undefined' ? localStorage.getItem('mizan_dark') : null;
const initialDark =
  storedDark === '1'
    ? true
    : storedDark === '0'
    ? false
    : initialTheme.colorMode === 'dark'
    ? true
    : initialTheme.colorMode === 'system' && typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)').matches
    : false;
document.documentElement.classList.toggle('dark', initialDark);
applyUiThemeToDocument(initialTheme, initialDark);

createRoot(document.getElementById('root')!).render(<App />);
