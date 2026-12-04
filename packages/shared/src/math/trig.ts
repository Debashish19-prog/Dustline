/**
 * Deterministic trigonometry.
 *
 * Math.sin and Math.cos are allowed to differ in the last bit between JavaScript engines, and the client
 * (V8, JavaScriptCore) and the server (V8) must produce identical simulation results for prediction to
 * line up. These use only + - * / and Math.floor, which IEEE 754 defines exactly, so every engine agrees.
 * Accuracy is about 1e-9, far finer than the 16-bit view angles sent over the wire.
 */

const TWO_PI = 6.283185307179586;
const PI = 3.141592653589793;
const HALF_PI = 1.5707963267948966;

/** sin(x) for x in [-π/2, π/2]: odd polynomial to x^15. */
function sinCore(x: number): number {
  const x2 = x * x;
  return (
    x *
    (1 +
      x2 *
        (-1 / 6 +
          x2 *
            (1 / 120 +
              x2 *
                (-1 / 5040 +
                  x2 *
                    (1 / 362880 +
                      x2 * (-1 / 39916800 + x2 * (1 / 6227020800 + x2 * (-1 / 1307674368000))))))))
  );
}

export function dsin(a: number): number {
  // reduce to [-π, π)
  let x = a - TWO_PI * Math.floor((a + PI) / TWO_PI);
  // fold into [-π/2, π/2]
  if (x > HALF_PI) x = PI - x;
  else if (x < -HALF_PI) x = -PI - x;
  return sinCore(x);
}

export function dcos(a: number): number {
  return dsin(a + HALF_PI);
}

/** Deterministic square root is Math.sqrt: IEEE 754 requires it to be correctly rounded. */
export const dsqrt = Math.sqrt;

export { TWO_PI, PI, HALF_PI };
