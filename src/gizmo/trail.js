// The thin purple path drawn while a gizmo part is dragged: from the press point to the finger.
//
// It is a screen-space overlay (SVG over the page), so it never touches the 3D scene or the store.
// It ignores pointer events, so it never blocks a touch.

const NS = 'http://www.w3.org/2000/svg';
const COLOR = '#c040ff';

export function createTrail() {
  let svg = null;
  let line = null;
  let pts = [];

  function ensure() {
    if (svg) return true;
    if (typeof document === 'undefined' || !document.body) return false;
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:50;display:none';
    line = document.createElementNS(NS, 'polyline');
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', COLOR);
    line.setAttribute('stroke-width', '1.5');
    line.setAttribute('stroke-linejoin', 'round');
    line.setAttribute('stroke-linecap', 'round');
    svg.appendChild(line);
    document.body.appendChild(svg);
    return true;
  }

  function draw() {
    line.setAttribute('points', pts.map((p) => `${p[0]},${p[1]}`).join(' '));
  }

  // Starts a new path at the press point.
  function start(x, y) {
    if (!ensure()) return;
    pts = [[x, y]];
    draw();
    svg.style.display = 'block';
  }

  // Adds the pointer's current position to the path.
  function add(x, y) {
    if (!svg || svg.style.display === 'none') return;
    const last = pts[pts.length - 1];
    if (last && last[0] === x && last[1] === y) return;
    pts.push([x, y]);
    draw();
  }

  // Removes the path when the finger lifts.
  function stop() {
    pts = [];
    if (svg) svg.style.display = 'none';
  }

  function dispose() {
    stop();
    if (svg) svg.remove();
    svg = null;
    line = null;
  }

  return { start, add, stop, dispose };
}
