import './app/styles.css';
import { startApp } from './app/app.ts';
import { MAIN_WALL, parseSaverLook, parseWallParams } from './app/screen-params.ts';
import { startSettings } from './app/settings-view.ts';

/** The view comes from the address, read once, exact values only: nothing else changes it. */
function viewFromLocation(): 'window' | 'background' | 'settings' | 'saver' {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  if (mode === 'background') return 'background';
  if (params.get('view') === 'settings') return 'settings';
  if (params.get('view') === 'saver') return 'saver';
  return 'window';
}

const root = document.getElementById('app');
if (root) {
  const view = viewFromLocation();
  if (view === 'settings') startSettings(root);
  else
    startApp(
      root,
      view,
      view === 'background' ? parseWallParams(window.location.search) : MAIN_WALL,
      view === 'saver' ? parseSaverLook(window.location.search) : null,
    );
}
