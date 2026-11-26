export const typeColors = { '系统': '#397f74', '账号': '#b07a35', '人员': '#6379a1', '项目': '#8b6b91', '资源': '#71816a', '文档': '#927463' };
export const statusNames = { active: '有效', inactive: '停用', archived: '已归档', ended: '已结束' };
export const roles = { admin: '管理员', editor: '编辑者', viewer: '查看者' };
export const colorOf = type => typeColors[type] || '#728183';
export const isStale = record => !record.verified_at || (Date.now() - new Date(record.verified_at).getTime()) > 90 * 86400000;
export const activeRelation = r => r.status === 'active' && (!r.start_date || r.start_date <= new Date().toLocaleDateString('en-CA')) && (!r.end_date || r.end_date >= new Date().toLocaleDateString('en-CA'));
export const needsReview = (node, relations) => isStale(node) || !node.owner || !relations.some(r => (r.source === node.id || r.target === node.id) && activeRelation(r));
export function neighborhood(id, nodes, relations, depth=1, includeEnded=false) {
  const known = new Set(nodes.map(n => n.id));
  const ids = new Set(known.has(id) ? [id] : []);
  for (let d=0; d<depth; d++) {
    const old = new Set(ids);
    relations.filter(r => includeEnded || activeRelation(r)).forEach(r => {
      if (old.has(r.source) && known.has(r.target)) ids.add(r.target);
      if (old.has(r.target) && known.has(r.source)) ids.add(r.source);
    });
  }
  return ids;
}
export function findPath(source, target, nodes, relations, includeEnded=false) {
  const known = new Set(nodes.map(n => n.id));
  if (!known.has(source) || !known.has(target)) return null;
  const queue = [[source]], visited = new Set([source]);
  while (queue.length) {
    const path = queue.shift(), last = path[path.length-1];
    if (last === target) return path;
    for (const r of relations) {
      if (!includeEnded && !activeRelation(r)) continue;
      const next = r.source === last ? r.target : r.target === last ? r.source : null;
      if (next && known.has(next) && !visited.has(next)) { visited.add(next); queue.push([...path, next]); }
    }
  }
  return null;
}
