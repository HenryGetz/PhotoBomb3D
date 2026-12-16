/** Yields one animation frame so pending React state (spinners/disabled UI) paints before heavy work. */
export function yieldForPaintFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });
}
