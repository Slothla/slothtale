function syncCloudflareKindV030(kind) {
  if (kind !== 'chats' && kind !== 'cards' && kind !== 'companion') throw Error('Invalid sync kind');
  return '/' + kind;
}

function syncCloudflareObjectPathV030(kind, id) {
  const path = syncCloudflareKindV030(kind);
  if (typeof id !== 'string' || !id) throw Error('Invalid sync object ID');
  return path + '/' + encodeURIComponent(id);
}

const syncCloudflareAdapterV030 = Object.freeze({
  id: 'cloudflare',
  async list(kind, since) {
    const path = syncCloudflareKindV030(kind) + (since ? '?since=' + encodeURIComponent(since) : '');
    const rows = await mzApi(path);
    let latest = since;
    if (Array.isArray(rows)) {
      for (const row of rows) {
        if (row && Number(row.updatedAt) > Number(latest)) latest = row.updatedAt;
      }
    }
    return {rows, cursor: latest};
  },
  async get(kind, id) {
    return mzApi(syncCloudflareObjectPathV030(kind, id));
  },
  async put(kind, id, payload) {
    return mzApi(syncCloudflareObjectPathV030(kind, id), 'PUT', payload);
  },
  async remove(kind, id, payload) {
    return mzApi(syncCloudflareObjectPathV030(kind, id), 'DELETE', payload);
  }
});

function syncAdapterV030() {
  if (typeof mzMe !== 'undefined' && mzMe?.github) return syncGithubAdapter || syncGithubUnavailable;
  return syncCloudflareAdapterV030;
}
