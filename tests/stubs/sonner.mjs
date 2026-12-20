/** Offline stand-in for the `sonner` toast library (it touches the DOM on import). */
const noop = () => undefined;
export const toast = Object.assign(noop, {
  success: noop,
  error: noop,
  info: noop,
  warning: noop,
  message: noop,
  loading: noop,
  dismiss: noop,
  promise: noop,
});
export const Toaster = () => null;
