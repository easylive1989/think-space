import type Database from "better-sqlite3";
import type { SpaceGroupRepository } from "../../domain/repositories";
import { createNamedGroupRepository } from "./named-group-repository";

export const createSqliteGroupRepository = (db: Database.Database): SpaceGroupRepository =>
  createNamedGroupRepository(db, "space_groups");
