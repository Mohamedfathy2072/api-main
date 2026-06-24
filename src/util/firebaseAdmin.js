const admin = require("firebase-admin");

if (!process.env.FIREBASE_ADMIN_CREDENTIALS_B64) {
    throw new Error("FIREBASE_ADMIN_CREDENTIALS_B64 env var is required");
}

// Guard against double-init — callers freely `require()` this module, and we
// want the default app created exactly once per process.
if (admin.apps.length === 0) {
    const serviceAccount = JSON.parse(
        Buffer.from(process.env.FIREBASE_ADMIN_CREDENTIALS_B64, "base64").toString("utf8"),
    );
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
    });
}

module.exports = admin;
