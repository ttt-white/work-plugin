// Timers take a signed 32-bit delay. Schedule a second wake-up for a
// collection with a deadline more than 24 days away, without polling it.
export function atCardDeadline(deadline: number, action: () => void) {
  let timer: number;
  function check() {
    const remaining = deadline - Date.now();
    if (remaining <= 0) action();
    else timer = window.setTimeout(check, Math.min(2_147_483_647, remaining));
  }
  check();
  return () => window.clearTimeout(timer);
}
