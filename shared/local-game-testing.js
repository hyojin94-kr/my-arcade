import { config } from './config.js';

export const localGameTesting =
  ['localhost','127.0.0.1','[::1]'].includes(location.hostname)
  && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(config.supabaseUrl);
