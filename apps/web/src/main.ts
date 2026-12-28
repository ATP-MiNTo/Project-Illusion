import './app/styles.css';
import { startApp } from './app/app.ts';
import { parseScreenNumber, startNumber } from './app/number-view.ts';
import { MAIN_WALL, parseSaverLook, parseWallParams } from './app/screen-params.ts';
import { startSettings } from './app/settings-view.ts';

/** The view comes from the address, read once, exact values only: nothing else changes it. */
function viewFromLocation(): 'window' | 'background' | 'settings' | 'saver' | 'number' {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode');
  if (mode === 'background') return 'background';
  const view = params.get('view');
  return view === 'settings' || view === 'saver' || view === 'number' ? view : 'window';
}

const root = document.getElementById('app');
if (root) {
  const view = viewFromLocation();
  // The number label is only a picture and a figure: no scene starts for it.
  if (view === 'number') startNumber(root, parseScreenNumber(window.location.search));
  else if (view === 'settings') {
    startSettings(root, new URLSearchParams(window.location.search).get('overlay') === '1');
  } else
    startApp(
      root,
      view,
      view === 'background' ? parseWallParams(window.location.search) : MAIN_WALL,
      view === 'saver' ? parseSaverLook(window.location.search) : null,
    );
}
