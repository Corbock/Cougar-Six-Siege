(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ZombieNavigation = factory();
})(typeof globalThis === "object" ? globalThis : this, function () {
  const radius = .35, cell = 1;
  const relevant = (c, y = 0) => c.y0 < y + 1.8 && c.y1 > y + .05;
  const breakable = (c) => c.bar && !c.bar.material;

  function obstruction(x, z, colliders, y = 0) {
    return colliders.find((c) => relevant(c, y) && x + radius > c.x0 && x - radius < c.x1 &&
      z + radius > c.z0 && z - radius < c.z1) || null;
  }

  function createElevatedGrid(bounds, colliders, links = []) {
    const spacing = .4, width = Math.floor((bounds.x1 - bounds.x0) / spacing) + 1;
    const height = Math.floor((bounds.z1 - bounds.z0) / spacing) + 1;
    const buckets = Array.from({ length: width * height }, () => []);
    for (const c of colliders) {
      if (c.y0 >= 12 || c.y1 <= .05) continue;
      const x0 = Math.max(0, Math.ceil((c.x0 - radius - spacing - bounds.x0) / spacing));
      const x1 = Math.min(width - 1, Math.floor((c.x1 + radius + spacing - bounds.x0) / spacing));
      const z0 = Math.max(0, Math.ceil((c.z0 - radius - spacing - bounds.z0) / spacing));
      const z1 = Math.min(height - 1, Math.floor((c.z1 + radius + spacing - bounds.z0) / spacing));
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) buckets[z * width + x].push(c);
    }
    const columns = new Array(buckets.length), nodes = [];
    for (let id = 0; id < buckets.length; id++) {
      const x = bounds.x0 + (id % width) * spacing, z = bounds.z0 + Math.floor(id / width) * spacing;
      const boxes = buckets[id].filter((c) => x + radius > c.x0 + 1e-6 && x - radius < c.x1 - 1e-6 &&
        z + radius > c.z0 + 1e-6 && z - radius < c.z1 - 1e-6), levels = [0];
      for (const c of boxes) {
        if (c.y1 <= 10 && x + radius > c.x0 && x - radius < c.x1 && z + radius > c.z0 && z - radius < c.z1 &&
          !levels.some((y) => Math.abs(y - c.y1) < .02)) levels.push(c.y1);
      }
      const column = [];
      for (const y of levels) {
        const blocking = boxes.filter((c) => relevant(c, y));
        if (blocking.some((c) => !breakable(c))) continue;
        const node = { id: nodes.length, column: id, x, y, z, cost: blocking.length ? 8 : 0 };
        nodes.push(node); column.push(node);
      }
      columns[id] = column;
    }
    // Links are two-way jumps (window vaults) between the nodes nearest to each end point
    const extra = new Map();
    const nodeNear = (point) => {
      const cx = Math.round((point.x - bounds.x0) / spacing), cz = Math.round((point.z - bounds.z0) / spacing);
      let best = null, distance = Infinity;
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
        for (const node of columns[nz * width + nx]) {
          const d = Math.hypot(node.x - point.x, node.z - point.z, (node.y - point.y) * 2);
          if (Math.abs(node.y - point.y) <= .3 && d < distance) { best = node; distance = d; }
        }
      }
      return best;
    };
    for (const [a, b] of links) {
      const from = nodeNear(a), to = nodeNear(b);
      if (!from || !to) continue;
      extra.set(from.id, (extra.get(from.id) || []).concat(to.id));
      extra.set(to.id, (extra.get(to.id) || []).concat(from.id));
    }
    return { bounds, width, height, spacing, buckets, columns, nodes, colliders, extra };
  }

  function elevatedPath(grid, start, goal) {
    const { bounds, width, height, spacing, buckets, columns, nodes, extra } = grid;
    function nearest(point, checkStart = false) {
      const x = Math.round((point.x - bounds.x0) / spacing), z = Math.round((point.z - bounds.z0) / spacing);
      let best = null, distance = Infinity;
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
        for (const node of columns[nz * width + nx]) {
          if (Math.abs(node.y - (point.y || 0)) > .7) continue;
          const d = Math.hypot(node.x - point.x, node.z - point.z, node.y - (point.y || 0));
          if (checkStart) {
            const steps = Math.max(1, Math.ceil(d / .1));
            let blocked = false;
            for (let i = 1; i <= steps; i++) {
              const x = point.x + (node.x - point.x) * i / steps, z = point.z + (node.z - point.z) * i / steps;
              if (obstruction(x, z, grid.colliders, Math.max(point.y || 0, node.y))) { blocked = true; break; }
            }
            if (blocked) continue;
          }
          if (d < distance) { best = node; distance = d; }
        }
      }
      return best;
    }
    const first = nearest(start, true), last = nearest(goal);
    if (!first || !last) return [];
    const scores = new Float64Array(nodes.length); scores.fill(Infinity); scores[first.id] = 0;
    const previous = new Int32Array(nodes.length); previous.fill(-1);
    const vaulted = new Uint8Array(nodes.length);
    const closed = new Uint8Array(nodes.length), heap = [];
    const heuristic = (node) => Math.abs(node.x - last.x) + Math.abs(node.z - last.z) + Math.abs(node.y - last.y);
    function push(id, priority) {
      let i = heap.length; heap.push({ id, priority });
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].priority <= priority) break;
        heap[i] = heap[p]; i = p;
      }
      heap[i] = { id, priority };
    }
    function pop() {
      const first = heap[0], last = heap.pop();
      if (heap.length) {
        let i = 0;
        while (i * 2 + 1 < heap.length) {
          let child = i * 2 + 1;
          if (child + 1 < heap.length && heap[child + 1].priority < heap[child].priority) child++;
          if (heap[child].priority >= last.priority) break;
          heap[i] = heap[child]; i = child;
        }
        heap[i] = last;
      }
      return first.id;
    }
    push(first.id, heuristic(first));
    while (heap.length) {
      const id = pop(), node = nodes[id];
      if (closed[id]) continue;
      if (id === last.id) {
        const result = [];
        for (let at = id; at !== first.id; at = previous[at]) result.push(vaulted[at] ? { ...nodes[at], vault: true } : nodes[at]);
        result.reverse();
        if (Math.hypot(first.x - start.x, first.z - start.z) > .15) result.unshift(first);
        return result;
      }
      closed[id] = 1;
      for (const target of extra.get(id) || []) {
        const score = scores[id] + 2;
        if (closed[target] || score >= scores[target]) continue;
        scores[target] = score; previous[target] = id; vaulted[target] = 1;
        push(target, score + heuristic(nodes[target]));
      }
      const x = node.column % width, z = Math.floor(node.column / width);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
        const column = nz * width + nx;
        for (const next of columns[column]) {
          if (closed[next.id] || Math.abs(next.y - node.y) > .7) continue;
          const feet = Math.max(node.y, next.y), boxes = buckets[node.column];
          const blocked = boxes.some((c) => {
            if (breakable(c) || !relevant(c, feet)) return false;
            let lo = 0, hi = 1;
            for (const [origin, delta, min, max] of [
              [node.x, next.x - node.x, c.x0 - radius, c.x1 + radius],
              [node.z, next.z - node.z, c.z0 - radius, c.z1 + radius]
            ]) {
              if (!delta) { if (origin <= min || origin >= max) return false; continue; }
              const a = (min - origin) / delta, b = (max - origin) / delta;
              lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
              if (lo >= hi - 1e-8) return false;
            }
            return true;
          });
          if (blocked) continue;
          const score = scores[id] + spacing * Math.hypot(dx, dz) + Math.abs(next.y - node.y) + next.cost;
          if (score >= scores[next.id]) continue;
          scores[next.id] = score; previous[next.id] = id; vaulted[next.id] = 0;
          push(next.id, score + heuristic(next));
        }
      }
    }
    return [];
  }

  function createGrid(bounds, colliders) {
    const width = Math.floor((bounds.x1 - bounds.x0) / cell) + 1;
    const height = Math.floor((bounds.z1 - bounds.z0) / cell) + 1;
    const cells = new Uint8Array(width * height);
    for (const c of colliders) {
      if (!relevant(c)) continue;
      const x0 = Math.max(0, Math.ceil((c.x0 - radius - bounds.x0) / cell));
      const x1 = Math.min(width - 1, Math.floor((c.x1 + radius - bounds.x0) / cell));
      const z0 = Math.max(0, Math.ceil((c.z0 - radius - bounds.z0) / cell));
      const z1 = Math.min(height - 1, Math.floor((c.z1 + radius - bounds.z0) / cell));
      const value = breakable(c) ? 1 : 2;
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
        const index = z * width + x;
        cells[index] = Math.max(cells[index], value);
      }
    }
    return { bounds, width, height, cells };
  }

  function path(grid, start, goal) {
    const { bounds, width, height, cells } = grid;
    const coord = (value, min, max) => Math.max(0, Math.min(max - 1, Math.round((value - min) / cell)));
    function nearest(point) {
      const x = coord(point.x, bounds.x0, width), z = coord(point.z, bounds.z0, height);
      if (cells[z * width + x] !== 2) return { x, z };
      let best = null, bestDistance = Infinity;
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nx >= width || nz < 0 || nz >= height || cells[nz * width + nx] === 2) continue;
        const distance = Math.hypot(bounds.x0 + nx * cell - point.x, bounds.z0 + nz * cell - point.z);
        if (distance < bestDistance) { best = { x: nx, z: nz }; bestDistance = distance; }
      }
      return best;
    }
    const first = nearest(start), last = nearest(goal);
    if (!first || !last) return [];
    const sx = first.x, sz = first.z, gx = last.x, gz = last.z;
    const startId = sz * width + sx, goalId = gz * width + gx;
    const scores = new Float64Array(cells.length); scores.fill(Infinity); scores[startId] = 0;
    const previous = new Int32Array(cells.length); previous.fill(-1);
    const closed = new Uint8Array(cells.length), heap = [];
    const heuristic = (x, z) => Math.abs(x - gx) + Math.abs(z - gz);
    function push(id, priority) {
      let i = heap.length; heap.push({ id, priority });
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].priority <= priority) break;
        heap[i] = heap[p]; i = p;
      }
      heap[i] = { id, priority };
    }
    function pop() {
      const first = heap[0], last = heap.pop();
      if (heap.length) {
        let i = 0;
        while (i * 2 + 1 < heap.length) {
          let child = i * 2 + 1;
          if (child + 1 < heap.length && heap[child + 1].priority < heap[child].priority) child++;
          if (heap[child].priority >= last.priority) break;
          heap[i] = heap[child]; i = child;
        }
        heap[i] = last;
      }
      return first.id;
    }
    push(startId, heuristic(sx, sz));
    while (heap.length) {
      const id = pop();
      if (closed[id]) continue;
      if (id === goalId) {
        const result = [];
        for (let at = id; at !== startId; at = previous[at]) {
          result.push({ x: bounds.x0 + (at % width) * cell, z: bounds.z0 + Math.floor(at / width) * cell });
        }
        result.reverse();
        if (Math.hypot(bounds.x0 + sx * cell - start.x, bounds.z0 + sz * cell - start.z) > .15)
          result.unshift({ x: bounds.x0 + sx * cell, z: bounds.z0 + sz * cell });
        return result;
      }
      closed[id] = 1;
      const x = id % width, z = Math.floor(id / width);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nx >= width || nz < 0 || nz >= height) continue;
        const next = nz * width + nx;
        if (cells[next] === 2 || closed[next]) continue;
        const score = scores[id] + 1 + (cells[next] === 1 ? 8 : 0);
        if (score >= scores[next]) continue;
        scores[next] = score; previous[next] = id;
        push(next, score + heuristic(nx, nz));
      }
    }
    return [];
  }

  return { obstruction, createGrid, path, createElevatedGrid, elevatedPath };
});
