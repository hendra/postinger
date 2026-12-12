import { render } from 'preact';
import { App } from './app';
import { ErrorBoundary } from './components/ErrorBoundary';
import { installGlobalErrorHandlers } from './lib/observability';
import './styles.css';

installGlobalErrorHandlers();

render(<ErrorBoundary><App /></ErrorBoundary>, document.getElementById('app')!);
