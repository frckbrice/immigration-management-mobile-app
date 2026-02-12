type Translator = (key: string, options?: any) => string;

const TECHNICAL_PATTERNS: RegExp[] = [
    /firebase/i,
    /\bauth\/[a-z-]+\b/i,
    /\baxios\b/i,
    /\bTypeError\b/,
    /\bReferenceError\b/,
    /\bSyntaxError\b/,
    /\bRangeError\b/,
    /\bUnhandled\b/i,
    /\bundefined\b/i,
    /\bnull\b/i,
    /\bstack\b/i,
    /\n\s*at\s+/i, // stack traces
    /\bError\s*\(/, // "Error (auth/...)"
];

export function looksTechnical(message: string): boolean {
    const value = message.trim();
    if (!value) return false;
    return TECHNICAL_PATTERNS.some((re) => re.test(value));
}

export function sanitizeUserFacingMessage(
    message: unknown,
    fallback: string,
): string {
    if (typeof message !== "string") {
        return fallback;
    }

    const trimmed = message.trim();
    if (!trimmed) return fallback;

    // If it looks like a stack trace or a technical error, do NOT show it to users.
    if (looksTechnical(trimmed)) {
        return fallback;
    }

    // Prevent overly long backend dumps from leaking into UI.
    if (trimmed.length > 300) {
        return fallback;
    }

    return trimmed;
}

const extractString = (value: any): string | undefined =>
    typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;

export function getUserFriendlyErrorMessage(
    error: any,
    t: Translator,
): string {
    const fallback = t("errors.generic");

    // Firebase auth errors
    const code = extractString(error?.code);
    if (code) {
        switch (code) {
            case "auth/invalid-credential":
            case "auth/wrong-password":
            case "auth/user-not-found":
                return t("auth.invalidCredentials", {
                    defaultValue: "Invalid email or password.",
                });
            case "auth/invalid-email":
                return t("validation.invalidEmail");
            case "auth/user-disabled":
                return t("auth.accountDisabled", {
                    defaultValue: "This account has been disabled.",
                });
            case "auth/network-request-failed":
                return t("errors.network");
            case "auth/too-many-requests":
                return t("auth.tooManyAttempts", {
                    defaultValue: "Too many attempts. Please try again later.",
                });
            default:
                return fallback;
        }
    }

    // Axios / API errors (prefer server-provided sanitized message)
    const apiMessage =
        extractString(error?.response?.data?.error) ||
        extractString(error?.response?.data?.message);
    if (apiMessage) {
        return sanitizeUserFacingMessage(apiMessage, fallback);
    }

    // Generic network-ish errors
    const genericMessage = extractString(error?.message);
    if (genericMessage) {
        if (/network\s*error|timeout|econnrefused|enotfound/i.test(genericMessage)) {
            return t("errors.network");
        }
        return sanitizeUserFacingMessage(genericMessage, fallback);
    }

    return fallback;
}


