import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import 'virtual:theme-tokens.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/shell.css';
import './styles/views.css';
import { App } from './App.tsx';
import { trackAppHeight } from './lib/app-height.ts';
import { applyThemeMode, loadThemeMode } from './theme/theme-mode.ts';

// Apply the saved theme before the first render to avoid a flash.
try {
  applyThemeMode(document.documentElement, loadThemeMode(window.localStorage));
} catch {
  // localStorage can throw when site data is blocked; System applies.
}

// The visible height, for full-screen layouts (100dvh can be taller).
trackAppHeight();

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');
render(<App />, root);

// The plugin scopes the service worker to the Vite base path.
registerSW({ immediate: true });
