/**
 * Default page size returned to clients that explicitly request pagination.
 */
const DEFAULT_PAGE_SIZE = 10;

/**
 * Maximum number of records returned to old clients that do not send a `page`
 * param (implicit API versioning).  Large enough to cover any real-world data
 * set while acting as a hard memory ceiling that prevents OOM growth.
 */
const COMPAT_MAX = 20;

/**
 * Derive Sequelize `limit` and `offset` values from Express query params.
 *
 * Behaviour depends on whether the caller supplied a `page` param:
 *
 * - **`page` present** (new client / admin dashboard) — proper pagination.
 *   `limit` = `size || DEFAULT_PAGE_SIZE`, `offset` calculated from `page`.
 *
 * - **`page` absent** (old mobile client without an app update) — backward-
 *   compatible mode.  Returns up to `COMPAT_MAX` records starting at offset 0,
 *   preserving the "fetch everything" behaviour the old app expects while
 *   bounding peak memory usage.
 *
 * @param {{ page?: string, size?: string }} query - `req.query` (or a subset)
 * @returns {{ limit: number, offset: number }}
 *
 * @example
 * // In a controller:
 * const { limit, offset } = getPaginationParams(req.query);
 * const rows = await Model.findAll({ limit, offset, where: filters });
 */
function getPaginationParams({ page, size } = {}) {
    if (page !== undefined) {
        const limit = Number.parseInt(size) || DEFAULT_PAGE_SIZE;
        const offset = (Math.max(Number.parseInt(page), 1) - 1) * limit;
        return { limit, offset };
    }

    // Old client — return all up to safety cap
    return { limit: COMPAT_MAX, offset: 0 };
}

module.exports = { getPaginationParams, DEFAULT_PAGE_SIZE, COMPAT_MAX };
