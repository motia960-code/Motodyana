
import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = 'https://wrddcbtuxodikrrqbgnn.supabase.co';

const SUPABASE_ANON_KEY =
  'sb_publishable_mO8VYGO1MKk8iEmdQJVqBg_5bzRCgFG';

export const isBackendConfigured =
  Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  {
    auth: {
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  }
);
