// LongDrive — on-screen touch feedback for steering.
//
// Swiping is LongDrive's steering "joystick". Where the phone cannot
// vibrate (every iPhone browser), the finger still gets an immediate answer:
//   • touch down  → a soft ice-blue ring appears under the finger
//   • lane swipe  → a quick chevron streak shoots out in the steer direction
//   • lift        → the ring fades
// Only transform / opacity are animated (Web Animations API), so it runs on
// the compositor and never slows the game. Nothing repeats while a finger
// simply rests on the screen.

export function createTouchFx(root) {
  const layer = document.createElement('div');
  layer.className = 'touch-fx';
  layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = '<i class="tfx-ring"></i><i class="tfx-streak"><b></b><b></b></i>';
  // under the HUD (#ui), over the road
  root.insertBefore(layer, root.querySelector('#ui'));
  const ring = layer.querySelector('.tfx-ring');
  const streak = layer.querySelector('.tfx-streak');
  const stats = { down: 0, swipe: 0, up: 0 };
  let ringAnim = null, streakAnim = null;
  const canAnimate = typeof ring.animate === 'function';

  const place = (el, x, y) => { el.style.left = x + 'px'; el.style.top = y + 'px'; };

  function down(x, y) {
    stats.down++;
    place(ring, x, y);
    if (!canAnimate) { ring.style.opacity = '1'; return; }
    if (ringAnim) ringAnim.cancel();
    ringAnim = ring.animate(
      [{ transform: 'translate(-50%,-50%) scale(.55)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }],
      { duration: 110, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' });
  }

  function swipe(dir, x, y) {
    stats.swipe++;
    const s = dir === 'left' ? -1 : 1;
    place(streak, x, y);
    streak.dataset.dir = dir;
    if (canAnimate) {
      if (streakAnim) streakAnim.cancel();
      streakAnim = streak.animate(
        [{ transform: `translate(-50%,-50%) translateX(${s * 6}px) scaleX(${s})`, opacity: 1 },
          { transform: `translate(-50%,-50%) translateX(${s * 46}px) scaleX(${s})`, opacity: 0 }],
        { duration: 220, easing: 'cubic-bezier(.15,.7,.3,1)', fill: 'forwards' });
      // the ring answers the swipe with a quick pulse
      if (ringAnim) ringAnim.cancel();
      ringAnim = ring.animate(
        [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1.35)', opacity: 0.85 },
          { transform: 'translate(-50%,-50%) scale(1.1)', opacity: 1 }],
        { duration: 160, easing: 'ease-out', fill: 'forwards' });
    }
  }

  function up() {
    stats.up++;
    if (!canAnimate) { ring.style.opacity = '0'; return; }
    if (ringAnim) ringAnim.cancel();
    ringAnim = ring.animate(
      [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1.25)', opacity: 0 }],
      { duration: 180, easing: 'ease-out', fill: 'forwards' });
  }

  /** Clear instantly (pause, game over, menus). */
  function clear() {
    for (const a of [ringAnim, streakAnim]) if (a) a.cancel();
    ringAnim = streakAnim = null;
    ring.style.opacity = '0';
    streak.style.opacity = '0';
  }

  return { down, swipe, up, clear, stats, el: layer };
}
