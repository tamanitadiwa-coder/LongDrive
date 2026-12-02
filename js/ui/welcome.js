// LongDrive — player name screen.
//
// First launch: the player must confirm a name before the menu opens.
// Settings → Change name opens the same screen with Cancel.
// Touch: type and Confirm. Keyboard: type, Enter confirms, Esc cancels (rename).
// Controller: D-pad moves between Suggest / Confirm (/ Cancel); ✕ presses —
// "Suggest a name" fills in a ready name, so no typing is needed.

import { validateHandle } from '../core/identity.js';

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
        spellcheck="false" enterkeyhint="go" placeholder="NightRider" aria-describedby="wel-msg" aria-label="Driver name">
    </form>
    <p class="wel-msg" id="wel-msg" aria-live="polite"></p>
    <button class="btn primary" id="wel-confirm" type="button">Confirm</button>
    <div class="wel-row">
      <button class="btn ghost small" id="wel-suggest" type="button">Suggest a name</button>
      <button class="btn ghost small" id="wel-cancel" type="button">Cancel</button>
    </div>
    <button class="btn ghost small wel-offline" id="wel-offline" type="button">Continue on this device</button>
    <p class="wel-note" id="wel-note"></p>
    <p class="wel-note wel-save" id="wel-save">LongDrive automatically saves your progress on this device. More in Settings.</p>`;
  root.appendChild(wrap);
  const $ = (id) => wrap.querySelector('#' + id);
  const input = $('wel-input'), msg = $('wel-msg'), confirmBtn = $('wel-confirm'), note = $('wel-note');
  const suggestBtn = $('wel-suggest'), cancelBtn = $('wel-cancel'), offlineBtn = $('wel-offline'), title = $('wel-title');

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
    confirmBtn.textContent = on ? 'Checking…' : mode === 'change' ? 'Save name' : 'Confirm';
  };
  function explain() {
    note.textContent = identity.online
      ? 'Your name is reserved for you, so no other driver can take it. No email or password needed.'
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
    if (!identity.online) { setMsg('Looks good.', 'ok'); return; }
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

  async function submit() {
    if (busy) return; // no double submissions
    const raw = input.value;
    setBusy(true);
    setMsg(identity.online ? 'Checking…' : '');
    let r;
    try {
      r = mode === 'change' ? await identity.rename(raw) : await identity.register(raw);
    } finally {
      setBusy(false);
    }
    if (r.ok) {
      setMsg(r.status === 'verified' ? 'Name reserved.' : 'Saved.', 'ok');
      onUi && onUi('select');
      close(true);
      return;
    }
    setMsg(r.message, 'bad');
    onUi && onUi('back');
    if ((r.code === 'network' || r.code === 'offline') && mode === 'first') {
      // never pretend it was reserved — offer to keep it on this device instead
      lastNetworkFail = raw;
      offlineBtn.classList.add('on');
      note.textContent = 'You can keep this name on this device and play now. It will be reserved automatically the next time you’re online (if someone took it first, you’ll be asked to pick another).';
    }
    input.focus({ preventScroll: true });
  }

  input.addEventListener('input', onInput);
  $('wel-form').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    else if (e.key === 'Escape' && mode === 'change') { e.preventDefault(); close(false); }
    e.stopPropagation(); // typing never steers, pauses or starts a run
  });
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
    title.textContent = m === 'change' ? 'CHANGE YOUR DRIVER NAME' : opts.retake ? 'YOUR NAME WAS TAKEN — PICK ANOTHER' : 'CHOOSE YOUR DRIVER NAME';
    input.value = m === 'change' ? identity.player.handle : '';
    offlineBtn.classList.remove('on');
    setBusy(false);
    explain();
    setMsg(m === 'change' ? '' : '3–16 letters or numbers. . _ - allowed.');
    wrap.classList.add('on');
    root.classList.add('welcome-open');
    // focus the field for typing (touch devices show their keyboard; harmless with a pad)
    setTimeout(() => { if (isOpen && !opts.noFocus) input.focus({ preventScroll: true }); }, 60);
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
    /** Controller ○/B or Esc outside the field: cancel a rename (a first name can't be skipped). */
    back() { if (mode === 'change') close(false); },
    el: wrap,
  };
}
