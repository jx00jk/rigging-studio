// The thin purple line shown while a gizmo part is dragged: a straight line from where the bone's
// middle was when the drag started to where it is now. It shows how far the bone has moved or turned,
// not the path of the finger.
//
// It is a screen-space overlay (SVG over the page), so it never touches the 3D scene or the store.
// It ignores pointer events, so it never blocks a touch.

const NS = 'http://www.w3.org/2000/svg';
const COLOR = '#c040ff';

export function createTrail() {
  let svg = null;
  let line = null;

  function ensure() {
    if (svg) return true;
    if (typeof document === 'undefined' || !document.body) return false;
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:50;display:none';
    line = document.createElementNS(NS, 'line');
    line.setAttribute('stroke', COLOR);
    line.setAttribute('stroke-width', '1.5');
    line.setAttribute('stroke-linecap', 'round');
    svg.appendChild(line);
    document.body.appendChild(svg);
    return true;
  }

  // Draws the line from point a to point b (client pixels, objects {x, y}).
  function show(a, b) {
    if (!a || !b || !ensure()) return;
    line.setAttribute('x1', a.x);
    line.setAttribute('y1', a.y);
    line.setAttribute('x2', b.x);
    line.setAttribute('y2', b.y);
    svg.style.display = 'block';
  }

  // Removes the line when the finger lifts.
  function stop() {
    if (svg) svg.style.display = 'none';
  }

  function dispose() {
    stop();
    if (svg) svg.remove();
    svg = null;
    line = null;
  }

  return { show, stop, dispose };
}
