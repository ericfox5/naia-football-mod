// Files that no division ever packs, ships or installs. Shared by every pack and installer step, so no division can:
//   build-pack.mjs  leaves them out of the targets it reads from a working copy (and says so)
//   make-delta.mjs  stops when a spec still names one (any pack, also a hand-made spec or a --config build)
//   build.mjs       stops when the delta it would put in an exe names one
//   the installer   (installer/src/engine.ts) never writes, checks or deletes one, whatever its delta says
// PS3_UPDATE is Sony's PS3 system update that sits on the game disc. The game does not use it (RPCS3 never reads it,
// a PS3 has its own system software), so it is not part of any mod. FCS 2.0.0 shipped it by mistake (206 MB, mostly
// new bytes in the data files); D2 and D3 leave it out. A working copy may still have the folder: it is left alone.

/** [rule, why]: a target name (disc/..., hdd/..., save/...) that matches is never packed. */
export const NEVER_PACK = [
  [/^disc\/PS3_UPDATE(\/|$)/i, "PS3_UPDATE is Sony's PS3 system update from the game disc; the game does not use it"],
];

/** Why this target name is never packed, or null when it may be. */
export function neverPacked(name) {
  const hit = NEVER_PACK.find(([rx]) => rx.test(String(name).replace(/\\/g, '/')));
  return hit ? hit[1] : null;
}

/** The targets that may be packed (the installer drops the others before it does anything). */
export function packable(targets) {
  return targets.filter((t) => !neverPacked(t.name));
}

/** Stops with an error when any of these target names may never be packed. */
export function assertPackable(names, where) {
  const bad = names.filter((n) => neverPacked(n));
  if (bad.length) {
    throw new Error(`${where}: ${bad.length} file(s) that are never packed: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? ', ...' : ''}. ${neverPacked(bad[0])}. Leave it out (tools/engine/pack-guard.mjs).`);
  }
}
