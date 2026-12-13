// 0x426634: draw a line into the frame, adding a fixed value to every pixel it crosses.
//
// The routine reads four globals (0x865028 x1, 0x865030 x0, 0x865034 y1, 0x86503c y0), advances
// x1 and y1 by the sign step first, and then walks a Bresenham from (x0, y0) until the walking x
// or y reaches the stored end.  Two versions share the walk:
//
//   all four coordinates on screen   -> no per-pixel clip, add 0x32 (50)
//   any coordinate off screen        -> clip each pixel, add 0x14 (20)
//
// A negative coordinate is a huge unsigned value in the original's `ja`, so it takes the clipped
// version.  `ebp` is (|dx| - |dy|) >> 1 (D1 FD is `sar ebp,1`).  The walk has three blocks: plot,
// the x step (0x4266d8) and the y step (0x4266ea), and each one jumps to one of the other two.
export const WIRE_ADD = 0x32;
export const WIRE_ADD_CLIP = 0x14;
export const WIRE_W = 320;
export const WIRE_H = 200;

const u = (v) => v >>> 0;

// The step the routine picks from the two ends, and whether all four ends are on screen.  The
// routine advances the stored end (0x865028 / 0x865034) by this step before it walks, and leaves
// the advanced values there, so a caller that draws two lines through the same end sees the
// second one start from the advanced point.
export function lineSteps(x0, y0, x1, y1) {
  const inside = u(x0) <= 0x13f && u(x1) <= 0x13f && u(y0) <= 0xc7 && u(y1) <= 0xc7;
  const stepX = (inside ? u(x1) < u(x0) : x1 < x0) ? -1 : 1;
  const stepY = (inside ? u(y1) < u(y0) : y1 < y0) ? -1 : 1;
  return [stepX, stepY, inside];
}

export function drawLine(frame, x0, y0, x1, y1) {
  const [stepX, stepY, inside] = lineSteps(x0, y0, x1, y1);
  const dx = (x1 - x0) * stepX;
  const dy = (y1 - y0) * stepY;
  x1 += stepX;
  y1 += stepY;

  const add = inside ? WIRE_ADD : WIRE_ADD_CLIP;
  const plot = inside
    ? (x, y) => { const i = y * WIRE_W + x; const v = frame[i] + add; frame[i] = v > 255 ? 255 : v; }
    : (x, y) => {
      if (u(y) > 0xc7 || u(x) > 0x13f) return;
      const i = y * WIRE_W + x;
      const v = frame[i] + add;
      frame[i] = v > 255 ? 255 : v;
    };

  let x = x0, y = y0;
  let ebp = (dx - dy) >> 1;
  let state = 0;                                     // 0 plot, 1 x step, 2 y step
  for (;;) {
    if (state === 0) {
      plot(x, y);
      state = ebp > 0 ? 1 : 2;
    } else if (state === 1) {
      ebp -= dy; x += stepX;
      if (dy > dx) state = 2;
      else if (x !== x1) state = 0;
      else return;
    } else {
      ebp += dx; y += stepY;
      if (dx >= dy) state = 1;
      else if (y !== y1) state = 0;
      else return;
    }
  }
}
