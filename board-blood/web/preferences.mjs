// Match the existing browser profile keys. Storage can be disabled.
const memory = new Map();

export function preference(key, value) {
  const name = `the-board:${key}`;

  if (value !== undefined) memory.set(name, String(value));

  try {
    const storage = key === "audio" ? sessionStorage : localStorage;

    if (value !== undefined) storage.setItem(name, String(value));
    else return storage.getItem(name) ?? memory.get(name);
  } catch {
    return memory.get(name);
  }
}

// Reload drops audible autoplay permission, not a deliberate mute.
if (
  performance.getEntriesByType("navigation")[0]?.type === "reload" &&
  preference("audio") === "on"
)
  preference("audio", "");
