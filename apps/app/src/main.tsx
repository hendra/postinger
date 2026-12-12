import { render } from 'preact';
import { App } from './app';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initPwaServiceWorker } from './pwa/usePwaState';
import { installGlobalErrorHandlers } from './lib/observability';
import './styles.css';

installGlobalErrorHandlers();

initPwaServiceWorker();
render(<ErrorBoundary><App /></ErrorBoundary>, document.getElementById('app')!);
