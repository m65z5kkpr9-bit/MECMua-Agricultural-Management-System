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
      syncOfflineQueue: async () => { throw sdkError; },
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
      listFieldFinances: async () => { throw sdkError; },
      createFieldFinance: async () => { throw sdkError; },
      deleteFieldFinance: async () => { throw sdkError; },
      listFieldDiagnoses: async () => { throw sdkError; },
      createFieldDiagnosis: async () => { throw sdkError; },
      listFieldAlerts: async () => { throw sdkError; },
      createFieldAlert: async () => { throw sdkError; },
      markFieldAlertRead: async () => { throw sdkError; },
      listFieldTelemetry: async () => { throw sdkError; },
      recordFieldTelemetry: async () => { throw sdkError; },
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

  function createRecordId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    if (!window.crypto?.getRandomValues) throw new Error('Secure random identifiers are unavailable.');
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  async function cachedRows(key) {
    const snapshot = await window.MECMuaOfflineStore?.getSnapshot(key);
    return Array.isArray(snapshot) ? snapshot : [];
  }

  async function cacheRows(key, rows) {
    await window.MECMuaOfflineStore?.putSnapshot(key, rows);
  }

  async function loadRows(key, query) {
    if (!navigator.onLine) return cachedRows(key);
    const { data, error } = await query;
    if (error) throw error;
    await cacheRows(key, data);
    return data;
  }

  async function mergeQueuedRows(rows, kind, fieldId) {
    if (!currentUser || !window.MECMuaOfflineStore) return rows;
    const queued = await window.MECMuaOfflineStore.listQueue(currentUser.id);
    const pending = queued
      .filter(item => item.kind === kind && item.payload?.field_id === fieldId)
      .map(item => ({
        ...item.payload,
        id: item.id,
        user_id: currentUser.id,
        queued: true,
        queueKind: item.kind,
        created_at: item.createdAt,
        analysis_pending: Boolean(item.analysisPending)
      }));
    const pendingIds = new Set(pending.map(item => item.id));
    return [...pending, ...rows.filter(item => !pendingIds.has(item.id))]
      .sort((left, right) => String(right.created_at || '').localeCompare(String(left.created_at || '')));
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
    async syncOfflineQueue(resolveDiagnosis) {
      if (!currentUser) throw new Error('Sign in before syncing offline data.');
      if (!window.MECMuaOfflineStore) throw new Error('Offline storage is unavailable.');
      const entries = await window.MECMuaOfflineStore.listQueue(currentUser.id);
      let synced = 0;
      const failures = [];

      for (let entry of entries) {
        try {
          if (entry.kind === 'field_diagnosis' && entry.analysisPending) {
            if (typeof resolveDiagnosis !== 'function') {
              throw new Error('AI diagnosis cannot be completed without an online resolver.');
            }
            const diagnosis = await resolveDiagnosis(entry);
            if (typeof diagnosis !== 'string' || !diagnosis.trim()) {
              throw new Error('AI diagnosis returned no text for the queued photo.');
            }
            entry = {
              ...entry,
              payload: { ...entry.payload, ai_diagnosis: diagnosis.trim() },
              analysisPending: false
            };
            await window.MECMuaOfflineStore.updateQueueEntry(entry);
          }

          let result;
          switch (entry.kind) {
            case 'field_log':
              result = await client.from('field_logs').upsert(entry.payload, { onConflict: 'id' });
              break;
            case 'field_finance':
              result = await client.from('field_finances').upsert(entry.payload, { onConflict: 'id' });
              break;
            case 'field_diagnosis':
              result = await client.from('field_diagnosis_logs').upsert(entry.payload, { onConflict: 'id' });
              break;
            case 'field_alert':
              result = await client.from('field_alerts').upsert(entry.payload, {
                onConflict: 'user_id,field_id,alert_type,alert_date',
                ignoreDuplicates: true
              });
              break;
            case 'field_telemetry':
              result = await client.from('field_telemetry_history').upsert(entry.payload, {
                onConflict: 'user_id,field_id,sample_date'
              });
              break;
            default:
              throw new Error(`Unsupported offline queue item kind: ${entry.kind}`);
          }
          if (result.error) throw result.error;
          await window.MECMuaOfflineStore.removeQueueEntry(entry.id, currentUser.id);
          synced += 1;
        } catch (error) {
          console.error(`Could not sync offline ${entry.kind} entry ${entry.id}:`, error);
          failures.push({ id: entry.id, kind: entry.kind, message: error.message || String(error) });
        }
      }

      return { synced, failures };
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
      return loadRows(`assigned-fields:${currentUser.id}`, client
        .from('user_fields')
        .select('id,user_id,field_name,latitude,longitude,geojson_data,rotation_plan,cameras,created_at')
        .eq('user_id', currentUser.id)
        .order('created_at', { ascending: false }));
    },
    async listFieldLogs(fieldId) {
      if (!currentUser) throw new Error('Sign in to view field logs.');
      if (!fieldId) throw new Error('A field is required.');
      const rows = await loadRows(`field-logs:${currentUser.id}:${fieldId}`, client
        .from('field_logs')
        .select('id,field_id,user_id,operation_type,log_date,amount,unit,note,created_at,updated_at')
        .eq('field_id', fieldId)
        .order('log_date', { ascending: false })
        .order('created_at', { ascending: false }));
      return mergeQueuedRows(rows, 'field_log', fieldId);
    },
    async createFieldLog(fieldId, log, recordId = createRecordId()) {
      if (!currentUser) throw new Error('Sign in to add a field log.');
      if (!fieldId) throw new Error('A field is required.');
      const record = {
        id: recordId,
        field_id: fieldId,
        user_id: currentUser.id,
        operation_type: log.operation_type,
        log_date: log.log_date,
        amount: log.amount ?? null,
        unit: log.unit?.trim() || null,
        note: log.note?.trim() || null
      };
      if (!navigator.onLine) {
        if (!window.MECMuaOfflineStore) throw new Error('Offline storage is unavailable.');
        await window.MECMuaOfflineStore.enqueue({
          id: recordId,
          userId: currentUser.id,
          kind: 'field_log',
          payload: record
        });
        return { ...record, created_at: new Date().toISOString(), queued: true };
      }
      const { data, error } = await client
        .from('field_logs')
        .insert(record)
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
    async listFieldFinances(fieldId) {
      if (!currentUser) throw new Error('Sign in to view field finances.');
      if (!fieldId) throw new Error('A field is required.');
      const rows = await loadRows(`field-finances:${currentUser.id}:${fieldId}`, client
        .from('field_finances')
        .select('id,user_id,field_id,field_name,entry_type,category,amount,area_dekar,note,entry_date,created_at')
        .eq('field_id', fieldId)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false }));
      return mergeQueuedRows(rows, 'field_finance', fieldId);
    },
    async createFieldFinance(entry, recordId = createRecordId()) {
      if (!currentUser) throw new Error('Sign in to add a finance entry.');
      if (!entry?.field_id || !entry.field_name) throw new Error('A field is required.');
      const record = {
        id: recordId,
        user_id: currentUser.id,
        field_id: entry.field_id,
        field_name: entry.field_name.trim(),
        entry_type: entry.entry_type,
        category: entry.category,
        amount: Number(entry.amount),
        area_dekar: Number(entry.area_dekar),
        note: entry.note?.trim() || null,
        entry_date: entry.entry_date || new Date().toISOString().slice(0, 10)
      };
      if (!['expense', 'income'].includes(record.entry_type) ||
          !['gübre', 'ilaç', 'mazot', 'sulama', 'işçilik', 'hasat', 'diğer'].includes(record.category) ||
          !Number.isFinite(record.amount) || record.amount <= 0 ||
          !Number.isFinite(record.area_dekar) || record.area_dekar <= 0) {
        throw new RangeError('Finance entry values are invalid.');
      }
      if (!navigator.onLine) {
        if (!window.MECMuaOfflineStore) throw new Error('Offline storage is unavailable.');
        await window.MECMuaOfflineStore.enqueue({
          id: recordId,
          userId: currentUser.id,
          kind: 'field_finance',
          payload: record
        });
        return { ...record, created_at: new Date().toISOString(), queued: true };
      }
      const { data, error } = await client
        .from('field_finances')
        .insert(record)
        .select('id,user_id,field_id,field_name,entry_type,category,amount,area_dekar,note,entry_date,created_at')
        .single();
      if (error) throw error;
      return data;
    },
    async deleteFieldFinance(entryId) {
      if (!currentUser) throw new Error('Sign in to delete a finance entry.');
      if (!entryId) throw new Error('A finance entry is required.');
      const { data, error } = await client
        .from('field_finances')
        .delete()
        .eq('id', entryId)
        .select('id')
        .single();
      if (error) throw error;
      return data;
    },
    async listFieldDiagnoses(fieldId) {
      if (!currentUser) throw new Error('Sign in to view diagnoses.');
      if (!fieldId) throw new Error('A field is required.');
      const rows = await loadRows(`field-diagnoses:${currentUser.id}:${fieldId}`, client
        .from('field_diagnosis_logs')
        .select('id,user_id,field_id,field_name,image_data_url,ai_diagnosis,severity,notes,created_at')
        .eq('field_id', fieldId)
        .order('created_at', { ascending: false }));
      return mergeQueuedRows(rows, 'field_diagnosis', fieldId);
    },
    async createFieldDiagnosis(entry, recordId = createRecordId(), analysisPending = false) {
      if (!currentUser) throw new Error('Sign in to save a diagnosis.');
      if (!entry?.field_name?.trim() || !entry.ai_diagnosis?.trim()) {
        throw new Error('A field name and diagnosis are required.');
      }
      if (entry.image_data_url && entry.image_data_url.length > 1600000) {
        throw new RangeError('The diagnosis image must be smaller than 1.6 MB.');
      }
      const record = {
        id: recordId,
        user_id: currentUser.id,
        field_id: entry.field_id || null,
        field_name: entry.field_name.trim(),
        image_data_url: entry.image_data_url || null,
        ai_diagnosis: entry.ai_diagnosis.trim(),
        severity: entry.severity || 'unknown',
        notes: entry.notes?.trim() || null
      };
      if (!navigator.onLine) {
        if (!window.MECMuaOfflineStore) throw new Error('Offline storage is unavailable.');
        await window.MECMuaOfflineStore.enqueue({
          id: recordId,
          userId: currentUser.id,
          kind: 'field_diagnosis',
          payload: record,
          analysisPending,
          aiContext: analysisPending ? entry.ai_context || null : null
        });
        return { ...record, created_at: new Date().toISOString(), queued: true, analysis_pending: analysisPending };
      }
      const { data, error } = await client
        .from('field_diagnosis_logs')
        .insert(record)
        .select('id,user_id,field_id,field_name,image_data_url,ai_diagnosis,severity,notes,created_at')
        .single();
      if (error) throw error;
      return data;
    },
    async listFieldAlerts(fieldId) {
      if (!currentUser) throw new Error('Sign in to view field alerts.');
      if (!fieldId) throw new Error('A field is required.');
      const rows = await loadRows(`field-alerts:${currentUser.id}:${fieldId}`, client
        .from('field_alerts')
        .select('id,user_id,field_id,alert_type,severity,message,is_read,alert_date,created_at')
        .eq('field_id', fieldId)
        .order('created_at', { ascending: false }));
      return mergeQueuedRows(rows, 'field_alert', fieldId);
    },
    async createFieldAlert(alert, recordId = createRecordId()) {
      if (!currentUser) throw new Error('Sign in to save an alert.');
      if (!alert?.field_id || !['frost', 'wind', 'moisture'].includes(alert.alert_type)) {
        throw new Error('An alert type and field are required.');
      }
      const record = {
        id: recordId,
        user_id: currentUser.id,
        field_id: alert.field_id,
        alert_type: alert.alert_type,
        severity: alert.severity,
        message: alert.message,
        is_read: false,
        alert_date: alert.alert_date || new Date().toISOString().slice(0, 10)
      };
      if (!navigator.onLine) {
        if (!window.MECMuaOfflineStore) throw new Error('Offline storage is unavailable.');
        const existing = (await window.MECMuaOfflineStore.listQueue(currentUser.id))
          .find(item => item.kind === 'field_alert' &&
            item.payload?.field_id === record.field_id &&
            item.payload?.alert_type === record.alert_type &&
            item.payload?.alert_date === record.alert_date);
        if (existing) return { ...existing.payload, id: existing.id, queued: true };
        await window.MECMuaOfflineStore.enqueue({
          id: recordId,
          userId: currentUser.id,
          kind: 'field_alert',
          payload: record
        });
        return { ...record, created_at: new Date().toISOString(), queued: true };
      }
      const { data, error } = await client
        .from('field_alerts')
        .upsert(record, {
          onConflict: 'user_id,field_id,alert_type,alert_date',
          ignoreDuplicates: true
        })
        .select('id,user_id,field_id,alert_type,severity,message,is_read,alert_date,created_at')
        .maybeSingle();
      if (error) throw error;
      return data;
    },
    async markFieldAlertRead(alertId) {
      if (!currentUser) throw new Error('Sign in to update an alert.');
      if (!alertId) throw new Error('An alert is required.');
      const { data, error } = await client
        .from('field_alerts')
        .update({ is_read: true })
        .eq('id', alertId)
        .select('id,is_read')
        .single();
      if (error) throw error;
      return data;
    },
    async listFieldTelemetry(fieldId) {
      if (!currentUser) throw new Error('Sign in to view field telemetry.');
      if (!fieldId) throw new Error('A field is required.');
      const rows = await loadRows(`field-telemetry:${currentUser.id}:${fieldId}`, client
        .from('field_telemetry_history')
        .select('id,user_id,field_id,field_name,ndvi,soil_moisture,temperature,wind_speed,recorded_at,sample_date')
        .eq('field_id', fieldId)
        .order('recorded_at', { ascending: false })
        .limit(180));
      return mergeQueuedRows(rows, 'field_telemetry', fieldId);
    },
    async recordFieldTelemetry(sample, recordId = createRecordId()) {
      if (!currentUser) throw new Error('Sign in to save telemetry.');
      if (!sample?.field_id || !sample.field_name?.trim()) {
        throw new Error('A field is required to save telemetry.');
      }
      const record = {
        id: recordId,
        user_id: currentUser.id,
        field_id: sample.field_id,
        field_name: sample.field_name.trim(),
        ndvi: Number.isFinite(sample.ndvi) ? sample.ndvi : null,
        soil_moisture: Number.isFinite(sample.soil_moisture) ? sample.soil_moisture : null,
        temperature: Number.isFinite(sample.temperature) ? sample.temperature : null,
        wind_speed: Number.isFinite(sample.wind_speed) ? sample.wind_speed : null,
        sample_date: sample.sample_date || new Date().toISOString().slice(0, 10)
      };
      if (!navigator.onLine) {
        if (!window.MECMuaOfflineStore) throw new Error('Offline storage is unavailable.');
        await window.MECMuaOfflineStore.enqueue({
          id: recordId,
          userId: currentUser.id,
          kind: 'field_telemetry',
          payload: record
        });
        return { ...record, recorded_at: new Date().toISOString(), queued: true };
      }
      const { data, error } = await client
        .from('field_telemetry_history')
        .upsert(record, { onConflict: 'user_id,field_id,sample_date' })
        .select('id,user_id,field_id,field_name,ndvi,soil_moisture,temperature,wind_speed,recorded_at,sample_date')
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
