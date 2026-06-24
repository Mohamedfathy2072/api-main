const cron = require("node-cron");
const { Op } = require("sequelize");
const Vendor = require("../models/vendor");
const User = require("../models/user");
const VendorWorkingHour = require("../models/vendorWorkingHour");
const {
    getCurrentDay,
    getPreviousDay,
    getCurrentTime,
    normalizeTime,
    isWithinWorkingHours,
    getTodayOpenDatetime,
    getYesterdayOpenDatetime,
} = require("../util/time");
const Logger = require("../util/logger");
const { CronLogger } = require("../util/logger");

/**
 * Vendor status cron — runs every minute.
 *
 * The cron manages vendor open/close status based on their weekly schedule.
 * It distinguishes between two categories of vendors:
 *
 * **Cron-managed vendors** — have a working-hour row for today with
 * `isClosed=false` and non-null open/close times. The cron opens or closes
 * them automatically based on whether the current Palestine time falls
 * within their working window.
 *
 * **Admin-managed vendors** — either have `isClosed=true` for today (explicit
 * day off), or have NULL open/close times, or have no working-hour row at all.
 * - `isClosed=true`: the cron closes these vendors (scheduled day off).
 * - NULL times / no row: the cron does NOT touch these vendors. Their status
 *   is controlled manually by the admin.
 *
 * The cron never overrides a vendor whose status is `"busy"`.
 *
 * **Midnight-crossing handling** — if yesterday's schedule has hours like
 * 23:00→07:00 (closeTime < openTime), the vendor is still within that shift
 * after midnight. Pass 1b detects this and keeps the vendor open until the
 * close time is reached, even though the calendar day has changed.
 */
cron.schedule("* * * * *", async () => {
    const startTime = Date.now();

    try {
        const currentDay = getCurrentDay();
        const previousDay = getPreviousDay();
        const currentTime = getCurrentTime();

        /** @type {{ vendorId: number, name: string, from: string, to: string, reason: string, schedule: string }[]} */
        const changes = [];
        let busySkipped = 0;
        let totalChecked = 0;

        // ── Pass 1: Cron-managed vendors (today's schedule) ───────────────
        // Find vendors with a valid schedule for today (isClosed=false,
        // non-null times) and set their status based on working hours.
        const workingHours = await VendorWorkingHour.findAll({
            where: {
                day: currentDay,
                isClosed: false,
                openTime: { [Op.ne]: null },
                closeTime: { [Op.ne]: null },
            },
        });

        const todayVendorIdSet = new Set(workingHours.map((wh) => wh.vendorId));
        const todayVendorIds = [...todayVendorIdSet];
        const todayVendors =
            todayVendorIds.length > 0
                ? await Vendor.findAll({
                      where: { id: { [Op.in]: todayVendorIds } },
                      include: [{ model: User, attributes: ["name"] }],
                  })
                : [];
        const vendorMap = new Map(todayVendors.map((v) => [v.id, v]));

        for (const wh of workingHours) {
            totalChecked++;
            const vendor = vendorMap.get(wh.vendorId);
            if (!vendor) continue;

            const vendorName = vendor.user?.name || `Vendor #${vendor.id}`;

            if (vendor.status === "busy") {
                busySkipped++;
                continue;
            }

            const shouldBeOpen = isWithinWorkingHours(currentTime, wh.openTime, wh.closeTime);
            let newStatus = shouldBeOpen ? "open" : "close";
            const vendorUpdate = { status: newStatus };
            let reason = "schedule";

            if (shouldBeOpen && vendor.forcedClosedAt) {
                // Cron would open — check if admin force-closed during this period.
                const todayOpenDatetime = getTodayOpenDatetime(wh.openTime);
                if (vendor.forcedClosedAt >= todayOpenDatetime) {
                    // Force-close happened during this open period — keep closed.
                    newStatus = "close";
                    vendorUpdate.status = "close";
                } else {
                    // New open period since force-close — resume normal, clear the lock.
                    vendorUpdate.forcedClosedAt = null;
                    reason = "schedule (force-close cleared)";
                }
            } else if (!shouldBeOpen && vendor.forcedOpenAt) {
                // Cron would close — admin force-opened, suppress the close.
                newStatus = "open";
                vendorUpdate.status = "open";
                reason = "force-open (admin)";
            } else if (shouldBeOpen && vendor.forcedOpenAt) {
                // Now inside the normal open window — clear the force-open lock.
                vendorUpdate.forcedOpenAt = null;
            }

            const needsUpdate =
                vendor.status !== newStatus ||
                vendorUpdate.forcedClosedAt === null ||
                vendorUpdate.forcedOpenAt === null;

            if (needsUpdate) {
                await Vendor.update(vendorUpdate, { where: { id: vendor.id } });
                if (vendor.status !== newStatus) {
                    changes.push({
                        vendorId: vendor.id,
                        name: vendorName,
                        from: vendor.status,
                        to: newStatus,
                        reason,
                        schedule: `${normalizeTime(wh.openTime)}-${normalizeTime(wh.closeTime)}`,
                    });
                }
            }
        }

        // ── Pass 1b: Previous day's midnight-crossing ─────────────────────
        // If yesterday has a midnight-crossing schedule (e.g. 18:00→05:23):
        //   - current < closeTime → vendor is still within the shift → open
        //   - current >= closeTime AND no today schedule → shift ended → close
        const yesterdayHours = await VendorWorkingHour.findAll({
            where: {
                day: previousDay,
                isClosed: false,
                openTime: { [Op.ne]: null },
                closeTime: { [Op.ne]: null },
            },
        });

        const yesterdayVendorIds = yesterdayHours.map((wh) => wh.vendorId).filter((id) => !vendorMap.has(id));
        if (yesterdayVendorIds.length > 0) {
            const yesterdayVendors = await Vendor.findAll({
                where: { id: { [Op.in]: yesterdayVendorIds } },
                include: [{ model: User, attributes: ["name"] }],
            });
            for (const v of yesterdayVendors) {
                vendorMap.set(v.id, v);
            }
        }

        for (const wh of yesterdayHours) {
            const open = normalizeTime(wh.openTime);
            const close = normalizeTime(wh.closeTime);
            const current = normalizeTime(currentTime);

            if (close < open && current < close) {
                totalChecked++;
                // Re-fetch vendor to get current status (may have been updated in Pass 1)
                const vendor = await Vendor.findOne({
                    where: { id: wh.vendorId },
                    include: [{ model: User, attributes: ["name"] }],
                });
                if (!vendor) continue;

                const vendorName = vendor.user?.name || `Vendor #${vendor.id}`;

                if (vendor.status === "busy") {
                    busySkipped++;
                    continue;
                }

                // Check if admin force-closed during this midnight-crossing shift.
                // The shift started yesterday at openTime, so compare against yesterday's open datetime.
                let suppressOpen = false;
                const midnightUpdate = { status: "open" };
                if (vendor.forcedClosedAt) {
                    const yesterdayOpenDatetime = getYesterdayOpenDatetime(wh.openTime);
                    if (vendor.forcedClosedAt >= yesterdayOpenDatetime) {
                        // Force-close happened during this shift — keep closed.
                        suppressOpen = true;
                    } else {
                        // Force-close was before this shift — clear it and open.
                        midnightUpdate.forcedClosedAt = null;
                    }
                }

                // Clear forcedOpenAt if set — we're inside the open window now,
                // same as Pass 1 does when shouldBeOpen = true.
                if (!suppressOpen && vendor.forcedOpenAt) {
                    midnightUpdate.forcedOpenAt = null;
                }

                const needsMidnightUpdate =
                    !suppressOpen &&
                    (vendor.status !== "open" ||
                        midnightUpdate.forcedClosedAt === null ||
                        midnightUpdate.forcedOpenAt === null);

                if (needsMidnightUpdate) {
                    await Vendor.update(midnightUpdate, { where: { id: vendor.id } });
                    if (vendor.status !== "open") {
                        changes.push({
                            vendorId: vendor.id,
                            name: vendorName,
                            from: vendor.status,
                            to: "open",
                            reason: "midnight-overflow",
                            schedule: `${open}-${close} (yesterday)`,
                        });
                    }
                }
            } else if (close < open && current >= close && !todayVendorIdSet.has(wh.vendorId)) {
                totalChecked++;
                const vendor = await Vendor.findOne({
                    where: { id: wh.vendorId },
                    include: [{ model: User, attributes: ["name"] }],
                });
                if (!vendor) continue;
                const vendorName = vendor.user?.name || `Vendor #${vendor.id}`;
                if (vendor.status === "busy") {
                    busySkipped++;
                    continue;
                }
                // Shift has ended — close the vendor. Clear forcedOpenAt if set
                // (forcedOpenAt bridges the pre-open gap only; once the shift ends it should close).
                const endUpdate = { status: "close" };
                if (vendor.forcedOpenAt) endUpdate.forcedOpenAt = null;

                if (vendor.status !== "close" || vendor.forcedOpenAt) {
                    await Vendor.update(endUpdate, { where: { id: vendor.id } });
                    if (vendor.status !== "close") {
                        changes.push({
                            vendorId: vendor.id,
                            name: vendorName,
                            from: vendor.status,
                            to: "close",
                            reason: "midnight-overflow-ended",
                            schedule: `${open}-${close} (yesterday)`,
                        });
                    }
                }
            }
        }

        // ── Pass 2: Explicitly closed today (isClosed=true) ──────────────
        // Vendors whose schedule row marks today as a day off should be
        // closed. Vendors with NULL times or no row at all are admin-managed
        // and are intentionally left untouched by the cron.
        const closedToday = await VendorWorkingHour.findAll({
            where: {
                day: currentDay,
                isClosed: true,
            },
            attributes: ["vendorId"],
        });
        const closedVendorIds = closedToday.map((wh) => wh.vendorId);

        if (closedVendorIds.length > 0) {
            const closedVendors = await Vendor.findAll({
                where: {
                    id: { [Op.in]: closedVendorIds },
                    status: { [Op.notIn]: ["busy", "close"] },
                },
                include: [{ model: User, attributes: ["name"] }],
            });

            for (const vendor of closedVendors) {
                totalChecked++;
                const vendorName = vendor.user?.name || `Vendor #${vendor.id}`;

                if (vendor.status === "busy") {
                    busySkipped++;
                    continue;
                }

                await Vendor.update({ status: "close" }, { where: { id: vendor.id } });
                changes.push({
                    vendorId: vendor.id,
                    name: vendorName,
                    from: vendor.status,
                    to: "close",
                    reason: "day-off",
                    schedule: "isClosed=true",
                });
            }
        }

        const duration = Date.now() - startTime;
        const opened = changes.filter((c) => c.to === "open");
        const closed = changes.filter((c) => c.to === "close");

        if (changes.length > 0) {
            const summary = [
                `VENDOR CRON | ${currentDay} ${currentTime}`,
                `  checked=${totalChecked} | changed=${changes.length} | opened=${opened.length} | closed=${closed.length} | busy_skipped=${busySkipped} | ${duration}ms`,
            ];

            for (const c of changes) {
                summary.push(
                    `  ${c.to === "open" ? "OPENED" : "CLOSED"}: "${c.name}" (id=${c.vendorId}) ${c.from}\u2192${c.to} [${c.reason}: ${c.schedule}]`,
                );
            }

            CronLogger.info(summary.join("\n"));
        }
    } catch (err) {
        Logger.error("Vendor cron error", err);
    }
});
