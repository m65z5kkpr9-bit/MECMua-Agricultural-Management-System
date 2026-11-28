(function () {
  const SUPABASE_URL = 'https://ripeobryuofziakpqzje.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_QJv3LRVceFh8s1A9Prn0Ww_VhL7abXx';
  let currentUser = null;

  if (!window.supabase?.createClient) {
    const sdkError = new Error('Supabase JS SDK did not load.');
    console.error(sdkError);
    window.MECMuaAuth = {
      get user() { return null; },
      signIn: async () => { throw sdkError; },
      signUp: async () => { throw sdkError; },
      signOut: async () => { throw sdkError; },
      listFields: async () => { throw sdkError; },
      saveField: async () => { throw sdkError; }
    };
    return;
  }

  // This publishable key is intended for browser use; table access must be protected by RLS.
  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: true,
      persistSession: true
    }
  });

  window.MECMuaAuth = {
    get user() {
      return currentUser;
    },
    async signIn(email, password) {
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    },
    async signUp(email, password) {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.href.split('#')[0] }
      });
      if (error) throw error;
      return data;
    },
    async signOut() {
      const { error } = await client.auth.signOut();
      if (error) throw error;
    },
    async listFields(userId) {
      const { data, error } = await client
        .from('user_fields')
        .select('id,field_name,latitude,longitude,geojson_data,rotation_plan,created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    async saveField(field) {
      if (!currentUser) {
        throw new Error('Sign in before saving a field.');
      }

      const { data, error } = await client
        .from('user_fields')
        .insert({ ...field, user_id: currentUser.id })
        .select('id,field_name,latitude,longitude,geojson_data,rotation_plan,created_at')
        .single();
      if (error) throw error;
      return data;
    }
  };

  client.auth.onAuthStateChange((_event, session) => {
    currentUser = session?.user ?? null;
    window.dispatchEvent(new CustomEvent('mecmua-auth-state', {
      detail: { user: currentUser }
    }));
  });
})();
