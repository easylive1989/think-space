import type Database from "better-sqlite3";
import type { FeedGroupRepository } from "../../domain/repositories";
import { createNamedGroupRepository } from "./named-group-repository";

export const createSqliteFeedGroupRepository = (db: Database.Database): FeedGroupRepository =>
  createNamedGroupRepository(db, "feed_groups");
