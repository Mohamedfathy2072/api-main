// Normalize any phone number to local format (0XXXXXXXXX)
// Handles: +972..., 972..., 0972..., 00972..., 02..., 0XXXXXXXXX, XXXXXXXXX
function normalizePhoneToLocal(phone) {
    if (!phone) return phone;

    // Remove non-digits
    let digits = phone.replace(/\D/g, "");

    // Handle old app bug: "02XXXXXXXXX" (11 digits starting with 02)
    // This comes from old code doing "0" + "0972...".slice(3) = "0" + "2..."
    if (digits.startsWith("02") && digits.length === 11) {
        digits = digits.slice(2); // Strip the "02", keep the 9-digit body
        return `0${digits}`;
    }

    // Strip leading zeros (handles 0972..., 00972..., etc.)
    while (digits.startsWith("0")) {
        digits = digits.slice(1);
    }

    // Remove 972 country code prefix if present
    if (digits.startsWith("972")) {
        digits = digits.slice(3);
    }

    // Re-add single leading 0 for local format
    return `0${digits}`;
}

module.exports = { normalizePhoneToLocal };
