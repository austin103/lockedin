CREATE TABLE vs_opponent_cache (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  opponent_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
