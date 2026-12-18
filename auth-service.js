(function () {
  const SUPABASE_URL = 'https://ripeobryuofziakpqzje.supabase.co';
  const SUPABASE_ANON_KEY = 'sb_publishable_QJv3LRVceFh8s1A9Prn0Ww_VhL7abXx';
  let currentUser = null;

  if (!window.supabase?.createClient) {
    const sdkError = new Error('Supabase JS SDK did not load.');
    console.error(sdkError);
    window.MECMuaAuth = {
      get user() { return null; },
      getGeminiFunctionConfig: () => { throw sdkError; },
      getSession: async () => { throw sdkError; },
      signIn: async () => { throw sdkError; },
      signUp: async () => { throw sdkError; },
      signOut: async () => { throw sdkError; },
      isAdmin: async () => { throw sdkError; },
      listAssignedFields: async () => { throw sdkError; },
      listFieldLogs: async () => { throw sdkError; },
      createFieldLog: async () => { throw sdkError; },
      updateFieldLog: async () => { throw sdkError; },
      deleteFieldLog: async () => { throw sdkError; },
      listProfiles: async () => { throw sdkError; },
      listAllFields: async () => { throw sdkError; },
      assignField: async () => { throw sdkError; },
      updateFieldCameras: async () => { throw sdkError; },
      deleteField: async () => { throw sdkError; },
      createAiChatLog: async () => { throw sdkError; },
      listAiChatLogs: async () => { throw sdkError; },
      listMyAdminMessages: async () => { throw sdkError; },
      sendAdminMessage: async () => { throw sdkError; },
      listAdminMessages: async () => { throw sdkError; },
      sendAdminReply: async () => { throw sdkError; },
      markAdminMessagesRead: async () => { throw sdkError; },
      subscribeDuoSync: () => { throw sdkError; },
      sendDuoSync: async () => { throw sdkError; }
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
  let duoChannel = null;
  let duoChannelUserId = null;

  function removeDuoChannel(channel = duoChannel) {
    if (!channel) return;
    if (duoChannel === channel) {
      duoChannel = null;
      duoChannelUserId = null;
    }
    client.removeChannel(channel).catch(error => {
      console.error('Could not close the Duo Sync channel:', error);
    });
  }

  function subscribeDuoSync(userId, onEvent, onStatus) {
    if (!currentUser || currentUser.id !== userId) {
      throw new Error('Duo Sync requires the signed-in user.');
    }
    if (typeof onEvent !== 'function' || typeof onStatus !== 'function') {
      throw new TypeError('Duo Sync event and status handlers are required.');
    }

    removeDuoChannel();
    const channel = client
      .channel(`mecmua-duo:${userId}`, {
        config: { private: true, broadcast: { self: false } }
      })
      .on('broadcast', { event: 'sync' }, ({ payload }) => onEvent(payload))
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'user_fields',
        filter: `user_id=eq.${userId}`
      }, () => onEvent({ type: 'fields' }))
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'field_logs'
      }, payload => onEvent({
        type: 'field_logs',
        fieldId: payload.new?.field_id || payload.old?.field_id || null
      }));

    duoChannel = channel;
    duoChannelUserId = userId;
    channel.subscribe((status, error) => {
      if (duoChannel === channel) onStatus(status, error || null);
    });

    return () => removeDuoChannel(channel);
  }

  async function sendDuoSync(type, payload) {
    if (!currentUser || !duoChannel || duoChannelUserId !== currentUser.id) {
      throw new Error('Duo Sync is not connected for the signed-in user.');
    }

    const result = await duoChannel.send({
      type: 'broadcast',
      event: 'sync',
      payload: {
        type,
        payload,
        senderId: currentUser.id,
        sentAt: new Date().toISOString()
      }
    });
    if (result !== 'ok') {
      throw new Error(`Duo Sync delivery failed: ${result}`);
    }
  }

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

  function validateMessage(message) {
    if (typeof message !== 'string') throw new TypeError('Message must be text.');
    const normalized = message.trim();
    if (!normalized || normalized.length > 4000) {
      throw new RangeError('Message must contain between 1 and 4000 characters.');
    }
    return normalized;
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
    getGeminiFunctionConfig() {
      return {
        url: `${SUPABASE_URL}/functions/v1/gemini-analyze`,
        apikey: SUPABASE_ANON_KEY
      };
    },
    async getSession() {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      return data.session;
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
    async listFieldLogs(fieldId) {
      if (!currentUser) throw new Error('Sign in to view field logs.');
      if (!fieldId) throw new Error('A field is required.');
      const { data, error } = await client
        .from('field_logs')
        .select('id,field_id,user_id,operation_type,log_date,amount,unit,note,created_at,updated_at')
        .eq('field_id', fieldId)
        .order('log_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    async createFieldLog(fieldId, log) {
      if (!currentUser) throw new Error('Sign in to add a field log.');
      if (!fieldId) throw new Error('A field is required.');
      const { data, error } = await client
        .from('field_logs')
        .insert({
          field_id: fieldId,
          user_id: currentUser.id,
          operation_type: log.operation_type,
          log_date: log.log_date,
          amount: log.amount ?? null,
          unit: log.unit?.trim() || null,
          note: log.note?.trim() || null
        })
        .select('id,field_id,user_id,operation_type,log_date,amount,unit,note,created_at,updated_at')
        .single();
      if (error) throw error;
      return data;
    },
    async updateFieldLog(logId, log) {
      if (!currentUser) throw new Error('Sign in to update a field log.');
      if (!logId) throw new Error('A field log is required.');
      const { data, error } = await client
        .from('field_logs')
        .update({
          operation_type: log.operation_type,
          log_date: log.log_date,
          amount: log.amount ?? null,
          unit: log.unit?.trim() || null,
          note: log.note?.trim() || null,
          updated_at: new Date().toISOString()
        })
        .eq('id', logId)
        .select('id,field_id,user_id,operation_type,log_date,amount,unit,note,created_at,updated_at')
        .single();
      if (error) throw error;
      return data;
    },
    async deleteFieldLog(logId) {
      if (!currentUser) throw new Error('Sign in to delete a field log.');
      if (!logId) throw new Error('A field log is required.');
      const { data, error } = await client
        .from('field_logs')
        .delete()
        .eq('id', logId)
        .select('id')
        .single();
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
    },
    async createAiChatLog(prompt, response) {
      if (!currentUser) throw new Error('Sign in before saving an AI conversation.');
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 20000) {
        throw new RangeError('AI prompt must contain between 1 and 20000 characters.');
      }
      if (typeof response !== 'string' || !response.trim() || response.length > 100000) {
        throw new RangeError('AI response must contain between 1 and 100000 characters.');
      }
      const { data, error } = await client
        .from('ai_chat_logs')
        .insert({
          user_id: currentUser.id,
          user_email: currentUser.email,
          prompt: prompt.trim(),
          response: response.trim()
        })
        .select('id,user_id,user_email,prompt,response,created_at')
        .single();
      if (error) throw error;
      return data;
    },
    async listAiChatLogs(limit = 200) {
      await requireAdmin();
      const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 500) : 200;
      const { data, error } = await client
        .from('ai_chat_logs')
        .select('id,user_id,user_email,prompt,response,created_at')
        .order('created_at', { ascending: false })
        .limit(safeLimit);
      if (error) throw error;
      return data;
    },
    async listMyAdminMessages() {
      if (!currentUser) throw new Error('Sign in to view support messages.');
      const { data, error } = await client
        .from('admin_messages')
        .select('id,user_id,sender_role,message,metadata,is_read,created_at')
        .eq('user_id', currentUser.id)
        .order('created_at', { ascending: true })
        .limit(500);
      if (error) throw error;
      return data;
    },
    async sendAdminMessage(message, metadata = null) {
      if (!currentUser) throw new Error('Sign in to message the admin team.');
      if (metadata !== null && (
        typeof metadata !== 'object' ||
        Array.isArray(metadata) ||
        JSON.stringify(metadata).length > 12000
      )) {
        throw new TypeError('Support message metadata must be a JSON object no larger than 12000 characters.');
      }
      const { data, error } = await client
        .from('admin_messages')
        .insert({
          user_id: currentUser.id,
          sender_role: 'user',
          message: validateMessage(message),
          metadata
        })
        .select('id,user_id,sender_role,message,metadata,is_read,created_at')
        .single();
      if (error) throw error;
      return data;
    },
    async listAdminMessages(userId = null, limit = 500) {
      await requireAdmin();
      const safeLimit = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), 1000) : 500;
      let query = client
        .from('admin_messages')
        .select('id,user_id,sender_role,message,metadata,is_read,created_at')
        .order('created_at', { ascending: true })
        .limit(safeLimit);
      if (userId) query = query.eq('user_id', userId);
      const { data, error } = await query;
      if (error) throw error;
      return data;
    },
    async sendAdminReply(userId, message) {
      await requireAdmin();
      if (typeof userId !== 'string' || !userId) {
        throw new TypeError('A user is required for an admin reply.');
      }
      const { data, error } = await client
        .from('admin_messages')
        .insert({
          user_id: userId,
          sender_role: 'admin',
          message: validateMessage(message),
          metadata: null
        })
        .select('id,user_id,sender_role,message,metadata,is_read,created_at')
        .single();
      if (error) throw error;
      return data;
    },
    async markAdminMessagesRead(userId) {
      await requireAdmin();
      if (typeof userId !== 'string' || !userId) {
        throw new TypeError('A user is required to mark messages as read.');
      }
      const { data, error } = await client
        .from('admin_messages')
        .update({ is_read: true })
        .eq('user_id', userId)
        .eq('sender_role', 'user')
        .eq('is_read', false)
        .select('id');
      if (error) throw error;
      return data.length;
    },
    subscribeDuoSync,
    sendDuoSync
  };

  client.auth.onAuthStateChange((_event, session) => {
    if (duoChannelUserId && duoChannelUserId !== session?.user?.id) {
      removeDuoChannel();
    }
    currentUser = session?.user ?? null;
    window.dispatchEvent(new CustomEvent('mecmua-auth-state', {
      detail: { user: currentUser }
    }));
  });
})();
