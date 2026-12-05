// LongDrive — player name screen.
//
// First launch: the player must confirm a name before the menu opens.
// Settings → Change name opens the same screen with Cancel.
// Touch: type and Confirm. Keyboard: type, Enter confirms, Esc cancels (rename).
// Controller: D-pad moves between Suggest / Confirm (/ Cancel); ✕ presses —
// "Suggest a name" fills in a ready name, so no typing is needed.
//
// With the online registry the screen also asks for a 4-digit PIN, and has
// four modes:
//   first    new driver: name + PIN        ("I've played before" → restore)
//   restore  sign back in: name + PIN → progress comes back from online
//   reserve  a name kept only on this phone gets reserved: name + PIN
//   change   rename (Settings)

import { validateHandle, validatePin } from '../core/identity.js';

export function createWelcome(root, { identity, onDone, onUi }) {
  const wrap = document.createElement('section');
  wrap.className = 'screen dim';
  wrap.id = 'scr-welcome';
  wrap.setAttribute('data-ui', '');
  wrap.setAttribute('aria-label', 'Choose your driver name');
  wrap.innerHTML = `
    <h1 class="wordmark wel-mark">Long<span>Drive</span></h1>
    <p class="eyebrow" id="wel-title">CHOOSE YOUR DRIVER NAME</p>
    <form class="wel-form" id="wel-form" autocomplete="off" novalidate>
      <input id="wel-input" type="text" inputmode="text" maxlength="16" autocomplete="off" autocapitalize="off" autocorrect="off"
        spellcheck="false" enterkeyhint="next" placeholder="NightRider" aria-describedby="wel-msg" aria-label="Driver name">
      <input id="wel-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off"
        enterkeyhint="go" placeholder="4-digit PIN" aria-describedby="wel-msg" aria-label="4-digit PIN">
    </form>
    <p class="wel-msg" id="wel-msg" aria-live="polite"></p>
    <button class="btn primary" id="wel-confirm" type="button">Confirm</button>
    <div class="wel-row">
      <button class="btn ghost small" id="wel-suggest" type="button">Suggest a name</button>
      <button class="btn ghost small" id="wel-cancel" type="button">Cancel</button>
    </div>
    <button class="btn ghost small wel-offline" id="wel-offline" type="button">Continue on this device</button>
    <button class="btn ghost small wel-switch" id="wel-switch" type="button">I’ve played before</button>
    <p class="wel-note" id="wel-note"></p>
    <p class="wel-note wel-save" id="wel-save">LongDrive automatically saves your progress on this device. More in Settings.</p>`;
  root.appendChild(wrap);
  const $ = (id) => wrap.querySelector('#' + id);
  const input = $('wel-input'), msg = $('wel-msg'), confirmBtn = $('wel-confirm'), note = $('wel-note');
  const suggestBtn = $('wel-suggest'), cancelBtn = $('wel-cancel'), offlineBtn = $('wel-offline'), title = $('wel-title');
  const pinInput = $('wel-pin'), switchBtn = $('wel-switch');
  // the PIN is asked whenever a name is being reserved or signed in to online
  const wantsPin = () => identity.online && (mode === 'first' || mode === 'restore' || mode === 'reserve' || mode === 'pin' || mode === 'delete'
    || (mode === 'change' && identity.player.status !== 'verified'));

  let mode = 'first';
  let busy = false;
  let checkTimer = 0;
  let checkSeq = 0;
  let lastNetworkFail = '';

  const setMsg = (text, tone = '') => { msg.textContent = text; msg.dataset.tone = tone; };
  const setBusy = (on) => {
    busy = on;
    confirmBtn.disabled = on;
    suggestBtn.disabled = on;
    offlineBtn.disabled = on;
    input.readOnly = on;
    switchBtn.disabled = on;
    pinInput.readOnly = on;
    confirmBtn.textContent = on ? (mode === 'restore' ? 'Signing in…' : 'Checking…')
      : mode === 'change' ? 'Save name' : mode === 'restore' ? 'Sign in' : mode === 'reserve' ? 'Reserve name' : mode === 'pin' ? 'Save PIN' : mode === 'delete' ? 'Delete account' : 'Confirm';
  };
  function explain() {
    $('wel-save').textContent = identity.online
      ? 'LongDrive saves your progress on this device automatically, and online with your name once it’s reserved.'
      : 'LongDrive automatically saves your progress on this device. More in Settings.';
    if (mode === 'restore') { note.textContent = 'Enter the name and PIN you chose before. Your progress comes back from online and joins anything on this phone.'; return; }
    if (mode === 'pin') { note.textContent = 'Your new PIN works on every phone straight away. Phones already signed in stay signed in.'; return; }
    if (mode === 'delete') { note.textContent = 'Your name is released and your online copy is deleted for good. Progress on this phone stays, saved here only. Enter your PIN to confirm.'; return; }
    note.textContent = identity.online
      ? 'Your name is yours alone — no other driver can take it — and your progress is kept online with it. Your PIN brings everything back on any phone. Keep it safe: there’s no email to reset it.'
      : 'Your name is saved on this device with your progress. Online name reservation isn’t live yet, so for now another driver could choose the same name.';
  }

  // Live feedback: rules are checked as you type; the server (if any) only
  // after a short pause, and an answer is shown only if it is still current.
  function onInput() {
    clearTimeout(checkTimer);
    const seq = ++checkSeq;
    offlineBtn.classList.remove('on');
    const raw = input.value;
    if (!raw.trim()) { setMsg('3–16 letters or numbers. . _ - allowed.'); return; }
    const v = validateHandle(raw);
    if (!v.ok) { setMsg(v.message, 'bad'); return; }
    if (!identity.online || mode === 'restore') { setMsg(mode === 'restore' ? '' : 'Looks good.', 'ok'); return; }
    setMsg('');
    checkTimer = setTimeout(async () => {
      const r = await identity.check(raw);
      if (seq !== checkSeq || busy) return;
      if (!r.ok) setMsg(r.message, 'bad');
      else if (r.available === true) setMsg(r.message === 'This is your name.' ? r.message : 'Available', 'ok');
      else if (r.available === false) setMsg(r.message, 'bad');
      else setMsg(r.message || 'Looks good.', ''); // couldn't check: say so, never "available"
    }, 450);
  }

  let lastResult = null;
  async function submit() {
    if (busy) return; // no double submissions
    const raw = input.value;
    const pin = pinInput.value;
    if (wantsPin()) {
      const v = validateHandle(raw);
      if (!v.ok && mode !== 'restore' && mode !== 'pin' && mode !== 'delete') { setMsg(v.message, 'bad'); input.focus({ preventScroll: true }); return; }
      const typed = mode === 'restore' || mode === 'delete'; // an existing PIN: only its shape is checked here
      if (typed ? !/^\d{4}$/.test(pin.trim()) : !validatePin(pin).ok) {
        setMsg(typed ? 'Enter your 4-digit PIN.' : validatePin(pin).message, 'bad');
        pinInput.focus({ preventScroll: true });
        return;
      }
    }
    setBusy(true);
    setMsg(identity.online ? (mode === 'restore' ? 'Signing in…' : 'Checking…') : '');
    let r;
    try {
      if (mode === 'restore') r = await identity.restore(raw, pin);
      else if (mode === 'pin') r = await identity.changePin(pin);
      else if (mode === 'delete') r = await identity.deleteAccount(pin);
      else if (mode === 'reserve') r = await identity.register(raw, pin);
      else if (mode === 'change') r = identity.player.status !== 'verified' && identity.online ? await identity.register(raw, pin) : await identity.rename(raw);
      else r = await identity.register(raw, pin);
    } finally {
      setBusy(false);
    }
    lastResult = r;
    if (r.ok) {
      setMsg(mode === 'restore' || mode === 'pin' || mode === 'delete' ? r.message : r.status === 'verified' ? 'Name reserved.' : 'Saved.', 'ok');
      onUi && onUi('select');
      pinInput.value = '';
      close(true);
      return;
    }
    setMsg(r.message, 'bad');
    onUi && onUi('back');
    if (r.code === 'pin' || r.code === 'pin_length' || /^pin_/.test(r.code || '')) { pinInput.value = ''; pinInput.focus({ preventScroll: true }); return; }
    if ((r.code === 'network' || r.code === 'offline') && mode === 'first') {
      // never pretend it was reserved — offer to keep it on this device instead
      lastNetworkFail = raw;
      offlineBtn.classList.add('on');
      note.textContent = 'You can keep this name on this device and play now. Next time you’re online you’ll be asked for a PIN to reserve it (if someone took it first, you’ll pick another). Your PIN isn’t stored on this phone.';
    }
    input.focus({ preventScroll: true });
  }

  input.addEventListener('input', onInput);
  $('wel-form').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (wantsPin() && !pinInput.value) pinInput.focus({ preventScroll: true }); else submit(); }
    else if (e.key === 'Escape' && (mode === 'change' || mode === 'reserve')) { e.preventDefault(); close(false); }
    e.stopPropagation(); // typing never steers, pauses or starts a run
  });
  pinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === 'Escape' && (mode === 'change' || mode === 'reserve' || mode === 'pin' || mode === 'delete')) { e.preventDefault(); close(false); }
    e.stopPropagation();
  });
  pinInput.addEventListener('input', () => {
    const clean = pinInput.value.replace(/\D/g, '').slice(0, 4);
    if (clean !== pinInput.value) pinInput.value = clean;
    if (mode !== 'restore' && clean.length === 4) { const p = validatePin(clean); setMsg(p.ok ? 'PIN set — remember it.' : p.message, p.ok ? 'ok' : 'bad'); }
  });
  switchBtn.addEventListener('click', () => { if (!busy) open(mode === 'restore' ? 'first' : 'restore', { noFocus: false }); });
  confirmBtn.addEventListener('click', submit);
  suggestBtn.addEventListener('click', () => {
    input.value = identity.suggest();
    onInput();
  });
  cancelBtn.addEventListener('click', () => close(false));
  offlineBtn.addEventListener('click', () => {
    const r = identity.keepPending(lastNetworkFail || input.value);
    if (r.ok) close(true);
    else setMsg(r.message, 'bad');
  });

  let isOpen = false;
  function open(m = 'first', opts = {}) {
    mode = m;
    isOpen = true;
    wrap.classList.toggle('change', m === 'change');
    title.textContent = m === 'change' ? 'CHANGE YOUR DRIVER NAME' : m === 'restore' ? 'WELCOME BACK — SIGN IN'
      : m === 'reserve' ? 'RESERVE YOUR NAME' : m === 'pin' ? 'CHOOSE A NEW PIN' : m === 'delete' ? 'DELETE ONLINE ACCOUNT' : opts.retake ? 'YOUR NAME WAS TAKEN — PICK ANOTHER' : 'CHOOSE YOUR DRIVER NAME';
    input.value = m === 'change' || m === 'reserve' ? identity.player.handle : '';
    pinInput.value = '';
    wrap.classList.toggle('pin', wantsPin());
    wrap.classList.toggle('restore', m === 'restore');
    wrap.classList.toggle('reserve', m === 'reserve' || m === 'pin' || m === 'delete');
    wrap.classList.toggle('pinonly', m === 'pin' || m === 'delete');
    // "I've played before" only where it helps: first launch with the online registry
    switchBtn.hidden = !identity.online || !(m === 'first' || m === 'restore');
    switchBtn.textContent = m === 'restore' ? 'I’m a new driver' : 'I’ve played before';
    cancelBtn.textContent = m === 'reserve' ? 'Later' : 'Cancel';
    offlineBtn.classList.remove('on');
    setBusy(false);
    explain();
    setMsg(m === 'change' || m === 'restore' ? '' : m === 'reserve' ? 'Choose a 4-digit PIN to protect your name and progress.' : '3–16 letters or numbers. . _ - allowed.');
    wrap.classList.add('on');
    root.classList.add('welcome-open');
    // focus the field for typing (touch devices show their keyboard; harmless with a pad)
    setTimeout(() => { if (isOpen && !opts.noFocus) (m === 'pin' || m === 'reserve' || m === 'delete' ? pinInput : input).focus({ preventScroll: true }); }, 60);
  }
  function close(done) {
    isOpen = false;
    clearTimeout(checkTimer);
    input.blur();
    wrap.classList.remove('on');
    root.classList.remove('welcome-open');
    onDone && onDone(done, mode);
  }

  return {
    open,
    get isOpen() { return isOpen; },
    get mode() { return mode; },
    /** Controller ○/B or Esc outside the field: cancel a rename / reserve; restore goes back to a new name. */
    back() { if (mode === 'change' || mode === 'reserve' || mode === 'pin' || mode === 'delete') close(false); else if (mode === 'restore') open('first'); },
    get lastResult() { return lastResult; },
    el: wrap,
  };
}
