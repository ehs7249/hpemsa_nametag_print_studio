(() => {
  const sharedStatus = byId('shared-status');
  const sharedMessage = byId('shared-message');
  const sharedList = byId('shared-list');
  const sharedName = byId('shared-name');
  let client, editing;
  let rows = [];
  let busy = false;
  let online = false;
  let refreshId = 0;

  function validTemplate(item) {
    return typeof item?.name === 'string' && item.name.trim() === item.name &&
      item.name.length > 0 && item.name.length <= 40 &&
      Object.entries(defaults).every(([section, settings]) =>
        Object.keys(settings).every(key => {
          const value = item.layout?.[section]?.[key];
          const {min, max, step} = limits[key];
          return Number.isInteger(value) && value >= min && value <= max && value % step === 0;
        }) &&
        Object.keys(item.layout[section]).length === Object.keys(settings).length
      ) && Object.keys(item.layout).length === Object.keys(defaults).length;
  }

  function renderShared() {
    const selected = sharedList.value;
    sharedList.length = 1;
    for (const row of rows) sharedList.add(new Option(row.name, row.id));
    sharedList.value = rows.some(row => row.id === selected) ? selected : '';
    const current = editing && rows.find(row => row.id === editing.id);
    const stale = editing && (!current || current.version !== editing.version);
    for (const action of ['shared-create', 'shared-load', 'shared-update', 'shared-delete']) {
      byId(action).disabled = busy ||
        ((action === 'shared-update' || action === 'shared-delete') && (!editing || stale));
    }
    byId('shared-editing').textContent = stale
      ? '다른 팀원이 수정하거나 삭제했습니다. 현재 조정값을 유지하려면 새 이름으로 저장할 수 있습니다. 최신 설정을 편집하려면 목록에서 다시 불러오세요.'
      : editing ? '편집 중 · ' + editing.name : '';
  }

  async function refresh() {
    if (!client) return;
    const request = ++refreshId;
    const next = [];
    let cursor;
    do {
      let query = client.from('nametag_templates').select('id,name,layout,version')
        .is('deleted_at', null).order('id').limit(200);
      if (cursor) query = query.gt('id', cursor);
      const {data, error} = await query;
      if (request !== refreshId) return;
      if (error) {
        sharedStatus.textContent = '공용 목록을 불러오지 못했습니다. 연결과 Supabase 공개 설정을 확인해 주세요.';
        return;
      }
      next.push(...data);
      cursor = data.length === 200 ? data.at(-1).id : null;
    } while (cursor);
    rows = next.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    renderShared();
    sharedStatus.textContent = online ? '공용 템플릿 실시간 연결됨' : '공용 목록을 불러왔습니다. 실시간 연결을 확인 중입니다.';
  }

  async function runShared(action) {
    if (busy) return;
    busy = true;
    sharedMessage.textContent = '';
    renderShared();
    try {
      await action();
    } catch (error) {
      sharedMessage.textContent = error.code === '23505'
        ? '같은 이름의 공용 템플릿이 있습니다.'
        : '요청을 완료하지 못했습니다. 연결과 Supabase 공개 설정을 확인해 주세요.';
    } finally {
      busy = false;
      renderShared();
    }
  }

  byId('shared-load').addEventListener('click', () => {
    const selected = rows.find(row => row.id === sharedList.value);
    if (!selected || !validTemplate(selected)) return;
    editing = selected;
    layout = structuredClone(selected.layout);
    sharedName.value = selected.name;
    renderControls();
    refreshPreview();
    renderShared();
    sharedMessage.textContent = '공용 템플릿을 적용했습니다.';
  });

  byId('shared-create').addEventListener('click', () => void runShared(async () => {
    const name = sharedName.value.trim();
    if (!name) {
      sharedMessage.textContent = '공용 템플릿 이름을 입력해 주세요.';
      sharedName.focus();
      return;
    }
    const {data, error} = await client.from('nametag_templates').insert({name, layout}).select('id,name,layout,version').single();
    if (error) throw error;
    editing = data;
    await refresh();
    sharedList.value = data.id;
    sharedMessage.textContent = '공용 템플릿을 저장했습니다.';
  }));

  async function changeShared(remove) {
    await runShared(async () => {
      const snapshot = editing;
      if (!snapshot) return;
      const name = sharedName.value.trim();
      if (!remove && !name) {
        sharedMessage.textContent = '공용 템플릿 이름을 입력해 주세요.';
        sharedName.focus();
        return;
      }
      if (remove && !window.confirm('공용 템플릿 “' + snapshot.name + '”을 삭제할까요?')) return;
      const {data: version, error} = await client.rpc('nametag_change', {
        p_id: snapshot.id, p_version: snapshot.version, p_name: name, p_layout: layout, p_delete: remove
      });
      if (error) throw error;
      if (version !== null) editing = remove ? null : {...snapshot, name, version};
      await refresh();
      sharedMessage.textContent = version === null
        ? '다른 팀원의 변경이 먼저 저장됐습니다. 현재 조정값을 보존했습니다.'
        : remove ? '공용 템플릿을 삭제했습니다.' : '공용 템플릿을 수정했습니다.';
    });
  }
  byId('shared-update').addEventListener('click', () => void changeShared(false));
  byId('shared-delete').addEventListener('click', () => void changeShared(true));

  async function initialize() {
    const {url, publishableKey} = window.NAMETAG_SUPABASE || {};
    if (!url || !publishableKey) return;
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url) ||
        !publishableKey.startsWith('sb_publishable_')) {
      sharedStatus.textContent = 'Supabase 프로젝트 URL과 Publishable key 설정을 확인해 주세요.';
      return;
    }
    try {
      const {createClient} = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.89.0/+esm');
      client = createClient(url, publishableKey, {
        auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}
      });
    } catch {
      sharedStatus.textContent = 'Supabase 연결 모듈을 불러오지 못했습니다.';
      return;
    }
    byId('shared-controls').hidden = false;
    client.channel('nametag-public-templates')
      .on('postgres_changes', {event: '*', schema: 'public', table: 'nametag_templates'}, () => void refresh())
      .subscribe(status => {
        online = status === 'SUBSCRIBED';
        if (online) void refresh();
        else sharedStatus.textContent = '실시간 연결을 복구 중입니다. 공용 목록을 주기적으로 확인합니다.';
      });
    void refresh();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void refresh();
    });
    setInterval(() => {
      if (!online && !document.hidden) void refresh();
    }, 30000);
  }
  void initialize();
})();
