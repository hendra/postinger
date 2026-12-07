import { render } from 'preact';
import { App } from './app';
import { initPwaServiceWorker } from './pwa/usePwaState';
import './styles.css';

initPwaServiceWorker();
render(<App />, document.getElementById('app')!);
