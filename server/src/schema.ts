import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const parlays = sqliteTable("parlays", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  legsJson: text("legs_json").notNull(),
  combinedProbability: real("combined_probability").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const boardCache = sqliteTable("board_cache", {
  id: integer("id").primaryKey(),
  payloadJson: text("payload_json").notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});

// Deep "last 10 vs opponent" history per player/current-team/opponent,
// walked season-by-season through ESPN game logs and cached here (12h TTL
// in code). Only games played for the player's current team are stored;
// the team is part of the row id, so older mixed-team rows are orphaned.
export const vsOpponentCache = sqliteTable("vs_opponent_cache", {
  id: text("id").primaryKey(),
  playerId: text("player_id").notNull(),
  opponentId: text("opponent_id").notNull(),
  payloadJson: text("payload_json").notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});

export const signups = sqliteTable("signups", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
