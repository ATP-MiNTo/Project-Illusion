import './app/styles.css';
import { startApp } from './app/app.ts';

const root = document.getElementById('app');
if (root) startApp(root);
