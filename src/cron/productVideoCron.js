const cron = require("node-cron");
const { Op } = require("sequelize");
const { S3Client, DeleteObjectCommand } = require("@aws-sdk/client-s3");

const ProductVideo = require("../models/productVideo");
const Logger = require("../util/logger");
const { CronLogger } = require("../util/logger");

const RETENTION_DAYS = Number(process.env.PRODUCT_VIDEO_REJECTED_RETENTION_DAYS || 30);
const TICK_LIMIT = 500;

const s3 = new S3Client({
    region: process.env.DO_SPACES_REGION,
    endpoint: process.env.DO_SPACES_ENDPOINT,
    credentials: {
        accessKeyId: process.env.DO_SPACES_KEY,
        secretAccessKey: process.env.DO_SPACES_SECRET,
    },
    forcePathStyle: true,
});

async function deleteFromSpaces(url) {
    if (!url) return;
    const marker = `${process.env.DO_SPACES_BUCKET_NAME}/`;
    const idx = url.indexOf(marker);
    if (idx === -1) return;
    const key = url.slice(idx + marker.length);
    if (!key) return;
    try {
        await s3.send(
            new DeleteObjectCommand({
                Bucket: process.env.DO_SPACES_BUCKET_NAME,
                Key: key,
            }),
        );
    } catch (err) {
        Logger.error(`productVideoCron deleteFromSpaces failed for ${key}: ${err.message}`);
    }
}

/**
 * Product video cleanup cron — runs daily at 03:00.
 *
 * Deletes rejected videos that have been in the rejected state for more than
 * `PRODUCT_VIDEO_REJECTED_RETENTION_DAYS` (default 30). Cleanup is two-step:
 * (1) remove the DO Spaces objects, (2) destroy the DB row. View history
 * cascades automatically via the FK on productVideoViews.
 *
 * Approved videos are never auto-deleted — vendor or admin must remove them
 * explicitly. Pending videos are also untouched (moderator backlog ≠ trash).
 */
cron.schedule("0 3 * * *", async () => {
    try {
        const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
        const stale = await ProductVideo.findAll({
            where: {
                status: "rejected",
                updatedAt: { [Op.lt]: cutoff },
            },
            limit: TICK_LIMIT,
        });

        if (stale.length === 0) {
            CronLogger.info("productVideoCron: no stale rejected videos");
            return;
        }

        CronLogger.info(`productVideoCron: cleaning up ${stale.length} rejected videos`);

        for (const video of stale) {
            await Promise.all([deleteFromSpaces(video.videoUrl), deleteFromSpaces(video.thumbnailUrl)]);
            await video.destroy();
        }

        CronLogger.info(`productVideoCron: cleaned up ${stale.length} rejected videos`);
    } catch (err) {
        Logger.error("productVideoCron tick failed", err);
    }
});
