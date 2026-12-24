import type { api } from "../api/client";

/** a board as GET /api/spaces/<id>/elements answers it: read once, then handed to the editor of its kind */
export type SpaceElements = Awaited<ReturnType<typeof api.getElements>>;
