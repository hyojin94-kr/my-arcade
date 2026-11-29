// Only public values from the dedicated arcade-games Supabase project.
export const config = Object.freeze({
  supabaseUrl: '',
  publishableKey: '',
});

export const onlineConfigured = Boolean(
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(config.supabaseUrl)
  && /^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishableKey)
);
