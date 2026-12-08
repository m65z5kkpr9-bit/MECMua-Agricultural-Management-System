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
      isAdmin: async () => { throw sdkError; },
      listAssignedFields: async () => { throw sdkError; },
      listProfiles: async () => { throw sdkError; },
      listAllFields: async () => { throw sdkError; },
      assignField: async () => { throw sdkError; },
      updateFieldCameras: async () => { throw sdkError; },
      deleteField: async () => { throw sdkError; }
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

  async function checkAdmin(userId) {
    if (!currentUser || currentUser.id !== userId) return false;
    const { data, error } = await client
      .from('admin_users')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;
    return Boolean(data);
  }

  async function requireAdmin() {
    if (!currentUser || !(await checkAdmin(currentUser.id))) {
      throw new Error('Admin access is required.');
    }
  }

  function copyFieldGeojson(geojson) {
    if (geojson === null || geojson === undefined) return null;
    const feature = typeof geojson === 'string' ? JSON.parse(geojson) : geojson;
    if (!feature || typeof feature !== 'object' || Array.isArray(feature)) {
      throw new Error('Field geometry must be a GeoJSON object.');
    }
    if (feature.type !== 'Feature') return feature;

    return {
      ...feature,
      properties: feature.properties && typeof feature.properties === 'object'
        && !Array.isArray(feature.properties)
        ? { ...feature.properties }
        : {}
    };
  }

  window.MECMuaAuth = {
    get user() {
      return currentUser;
    },
    async signIn(identifier, password) {
      const submittedIdentifier = identifier.trim();
      let email = submittedIdentifier;
      if (!submittedIdentifier.includes('@')) {
        const { data, error } = await client.rpc('resolve_login_email', {
          identifier: submittedIdentifier.toLowerCase()
        });
        if (error) throw error;
        if (typeof data !== 'string' || !data) {
          const invalidCredentials = new Error('Kullanıcı adı veya şifre hatalı.');
          invalidCredentials.code = 'invalid_credentials';
          throw invalidCredentials;
        }
        email = data;
      }

      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) {
        if (error.code === 'invalid_credentials') {
          const invalidCredentials = new Error('Kullanıcı adı veya şifre hatalı.');
          invalidCredentials.code = 'invalid_credentials';
          throw invalidCredentials;
        }
        throw error;
      }
      return data;
    },
    async signUp(email, password, username) {
      const normalizedUsername = typeof username === 'string'
        ? username.trim().toLowerCase()
        : '';
      if (!/^[a-z0-9_.]{3,24}$/.test(normalizedUsername)) {
        throw new Error('Kullanıcı adı 3-24 karakter olmalı; yalnızca küçük harf, rakam, nokta ve alt çizgi kullanılabilir.');
      }
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: window.location.href.split('#')[0],
          data: { username: normalizedUsername }
        }
      });
      if (error) throw error;
      return data;
    },
    async signOut() {
      const { error } = await client.auth.signOut();
      if (error) throw error;
    },
    async isAdmin(userId) {
      return checkAdmin(userId);
    },
    async listAssignedFields() {
      if (!currentUser) throw new Error('Sign in to view assigned fields.');
      const { data, error } = await client
        .from('user_fields')
        .select('id,user_id,field_name,latitude,longitude,geojson_data,rotation_plan,cameras,created_at')
        .eq('user_id', currentUser.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    async listProfiles() {
      await requireAdmin();
      const { data, error } = await client
        .from('user_profiles')
        .select('id,email,username')
        .order('email', { ascending: true });
      if (error) throw error;
      return data;
    },
    async listAllFields() {
      await requireAdmin();
      const { data, error } = await client
        .from('user_fields')
        .select('id,user_id,field_name,latitude,longitude,geojson_data,rotation_plan,cameras,created_at')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    async assignField(field) {
      await requireAdmin();
      const { data, error } = await client
        .from('user_fields')
        .insert({
          user_id: field.user_id,
          field_name: field.field_name,
          latitude: field.latitude,
          longitude: field.longitude,
          geojson_data: copyFieldGeojson(field.geojson_data),
          rotation_plan: field.rotation_plan ?? null,
          cameras: field.cameras ?? []
        })
        .select('id,field_name,latitude,longitude,geojson_data,rotation_plan,cameras,created_at')
        .single();
      if (error) throw error;
      return data;
    },
    async updateFieldCameras(fieldId, cameras) {
      if (!currentUser) throw new Error('Sign in to update field cameras.');
      const { data, error } = await client.rpc('update_field_cameras', {
        p_field_id: fieldId,
        p_cameras: cameras
      });
      if (error) throw error;
      return data;
    },
    async deleteField(fieldId) {
      await requireAdmin();
      const { data, error } = await client
        .from('user_fields')
        .delete()
        .eq('id', fieldId)
        .select('id')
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
