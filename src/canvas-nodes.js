export function mergeCanvasNodes(current, projected) {
  const byId = new Map(current.map(node => [node.id, node]));
  return projected.map(node => {
    const live = byId.get(node.id);
    if (!live) return node;

    const position = live.dragging ? live.position : node.position;
    if (live.data === node.data && live.selected === node.selected && live.draggable === node.draggable &&
        live.position.x === position.x && live.position.y === position.y) return live;

    // Keep React Flow's measurements so the node and its edge handles stay visible.
    return { ...live, ...node, position };
  });
}

export function finishedPositions(changes) {
  return Object.fromEntries(changes.flatMap(change =>
    change.type === 'position' && change.position && change.dragging === false
      ? [[change.id, change.position]]
      : []
  ));
}
