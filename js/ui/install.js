// LongDrive — "Add to Home Screen" help. (Separate from saving: progress
// saves automatically either way; this only makes LongDrive quicker to open.)
//
// One button on the main menu opens a short sheet with the steps for THIS
// browser. Where the browser offers a real install prompt (Chrome, Edge,
// Samsung Internet on Android/desktop) the sheet's button triggers it.
// Where installing isn't possible, the sheet says so instead of pretending.
// Never shown automatically, never during a run. Hidden once the game is
// already running from the Home Screen.

const SHARE_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M12 3v12M7.5 7.5 12 3l4.5 4.5M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>`;
const ADD_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 8.5v7M8.5 12h7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
const DOTS_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="19" r="1.8" fill="currentColor"/></svg>`;

/** Which instructions fit this browser. Pure: takes navigator-like info (testable). */
export function detectPlatform({ ua = '', standalone = false, hasPrompt = false, maxTouchPoints = 0, platform = '' } = {}) {
  if (standalone) return 'installed';
  const ios = /iP(hone|od|ad)/.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  if (ios) {
    if (/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua)) return 'ios-other';
    return 'ios-safari';
  }
  if (hasPrompt) return 'prompt';
  const android = /Android/.test(ua);
  if (android && /Firefox\//.test(ua)) return 'android-firefox';
  if (android) return 'android-menu';
  if (/Macintosh/.test(ua) && /Version\/\d+.*Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) return 'mac-safari';
  if (/Firefox\//.test(ua)) return 'desktop-unsupported';
  if (/Chrome|Edg\//.test(ua)) return 'desktop-menu';
  return 'unknown';
}

const STEPS = {
  'ios-safari': {
    title: 'Add to your Home Screen',
    steps: [[SHARE_SVG, 'Tap the <b>Share</b> button in Safari’s toolbar.'], [ADD_SVG, 'Scroll down and choose <b>Add to Home Screen</b>.'], ['', 'Tap <b>Add</b>.']],
  },
  'ios-other': {
    title: 'Add to your Home Screen',
    steps: [[SHARE_SVG, 'Tap <b>Share</b> (next to the address bar or in the menu).'], [ADD_SVG, 'Choose <b>Add to Home Screen</b>, then <b>Add</b>.'], ['', 'Don’t see it? Open this page in <b>Safari</b> and add it from there.']],
  },
  prompt: { title: 'Install LongDrive', steps: [['', 'Tap <b>Install</b> below and confirm.']], install: true },
  'android-menu': {
    title: 'Add to your Home Screen',
    steps: [[DOTS_SVG, 'Open your browser’s menu <b>⋮</b>.'], [ADD_SVG, 'Choose <b>Install app</b> or <b>Add to Home screen</b>.'], ['', 'Confirm.']],
  },
  'android-firefox': {
    title: 'Add to your Home Screen',
    steps: [[DOTS_SVG, 'Open Firefox’s menu <b>⋮</b>.'], [ADD_SVG, 'Choose <b>Add to Home screen</b> (or <b>Install</b>).'], ['', 'Confirm.']],
  },
  'mac-safari': { title: 'Keep LongDrive in your Dock', steps: [['', 'In Safari’s menu bar choose <b>File → Add to Dock…</b>'], ['', 'Click <b>Add</b>.']] },
  'desktop-menu': { title: 'Install LongDrive', steps: [['', 'Click the <b>install</b> icon at the right of the address bar, or open the browser menu and choose <b>Install LongDrive</b>.']] },
  'desktop-unsupported': { title: 'Keep LongDrive close', steps: [['', 'This browser can’t install web games. <b>Bookmark</b> this page — or open it in Chrome, Edge or Safari to install it.']], unsupported: true },
  unknown: { title: 'Keep LongDrive close', steps: [['', 'Look for <b>Add to Home Screen</b> or <b>Install</b> in your browser’s menu. If there isn’t one, <b>bookmark</b> this page.']] },
  installed: { title: 'LongDrive is on your Home Screen', steps: [['', 'You’re already playing the installed game.']] },
};

/** The Home Screen steps for a platform, as plain HTML list items (Settings card). */
export function homeScreenSteps(p) {
  if (p === 'ios-safari' || p === 'ios-other') {
    // the owner's exact wording
    return ['Open LongDrive in Safari.', 'Tap the <b>Share</b> button.', 'Select <b>Add to Home Screen</b>.', 'Tap <b>Add</b>.'];
  }
  if (p === 'prompt') return ['Tap <b>Add to Home Screen</b> below.', 'Choose <b>Install</b> and confirm.'];
  return (STEPS[p] || STEPS.unknown).steps.map(([, text]) => text);
}

export function createInstallHelp(root, { getOfflineReady, onUi, onClose }) {
  let deferred = null; // the browser's real install prompt, if it offers one
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep it for the button — never pop it up by itself
    deferred = e;
    refresh();
  });
  window.addEventListener('appinstalled', () => { deferred = null; refresh(); });

  const isStandalone = () => window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  const platform = () => detectPlatform({
    ua: navigator.userAgent, standalone: isStandalone(), hasPrompt: !!deferred,
    maxTouchPoints: navigator.maxTouchPoints || 0, platform: navigator.platform || '',
  });

  const wrap = document.createElement('section');
  wrap.className = 'screen dim';
  wrap.id = 'scr-install';
  wrap.setAttribute('data-ui', '');
  wrap.setAttribute('aria-label', 'Add LongDrive to your Home Screen');
  wrap.innerHTML = `
    <p class="eyebrow">ADD TO HOME SCREEN</p>
    <h2 class="ins-title" id="ins-title"></h2>
    <ol class="ins-steps" id="ins-steps"></ol>
    <p class="ins-why">It opens like an app, straight from your Home Screen. Your progress saves automatically either way.</p>
    <p class="ins-offline" id="ins-offline"></p>
    <button class="btn primary" id="ins-install" type="button">Install</button>
    <button class="btn ghost small" id="ins-done" type="button">Done</button>`;
  root.appendChild(wrap);
  const $ = (id) => wrap.querySelector('#' + id);

  function refresh() {
    const p = platform();
    const s = STEPS[p] || STEPS.unknown;
    wrap.dataset.platform = p;
    $('ins-title').textContent = s.title;
    $('ins-steps').innerHTML = s.steps.map(([icon, text]) => `<li>${icon ? `<span class="ins-ico">${icon}</span>` : ''}<span>${text}</span></li>`).join('');
    $('ins-install').hidden = !s.install;
    const ready = getOfflineReady ? getOfflineReady() : null;
    $('ins-offline').textContent = ready === true
      ? 'Ready to play without internet on this device.'
      : ready === false
        ? 'Getting ready to play without internet — keep LongDrive open with a connection for a moment.'
        : 'Playing without internet needs one full load with a connection first.';
  }

  $('ins-install').addEventListener('click', async () => {
    if (!deferred) { refresh(); return; }
    const ev = deferred;
    deferred = null; // a prompt can only be used once
    try {
      ev.prompt();
      const choice = await ev.userChoice;
      $('ins-offline').textContent = choice && choice.outcome === 'accepted' ? 'Installed — find LongDrive on your Home Screen.' : $('ins-offline').textContent;
    } catch (_) { /* browser refused: steps stay visible */ }
    refresh();
  });
  $('ins-done').addEventListener('click', () => close());

  let isOpen = false;
  function open() { refresh(); isOpen = true; wrap.classList.add('on'); root.classList.add('install-open'); }
  function close() { isOpen = false; wrap.classList.remove('on'); root.classList.remove('install-open'); onClose && onClose(); }
  return {
    open, close,
    get isOpen() { return isOpen; },
    get platform() { return platform(); },
    /** Whether the main-menu button should be shown at all. */
    get worthShowing() { return platform() !== 'installed'; },
  };
}
