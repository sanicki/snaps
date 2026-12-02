import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App.tsx';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root element');
render(<App />, root);

// The plugin scopes the service worker to the Vite base path.
registerSW({ immediate: true });
