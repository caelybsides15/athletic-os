import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);

// Ask the browser to keep our data (home-screen web apps are usually granted this).
navigator.storage?.persist?.().catch(() => {});
