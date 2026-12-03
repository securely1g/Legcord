// Chromium network errors that may clear when a network or its DNS becomes ready.
// Canceled navigations, certificate errors and policy blocks must keep their normal behavior.
const transientErrors = new Set([
    -7, // TIMED_OUT
    -21, // NETWORK_CHANGED
    -100, // CONNECTION_CLOSED
    -101, // CONNECTION_RESET
    -102, // CONNECTION_REFUSED
    -103, // CONNECTION_ABORTED
    -105, // NAME_NOT_RESOLVED
    -106, // INTERNET_DISCONNECTED
    -109, // ADDRESS_UNREACHABLE
    -118, // CONNECTION_TIMED_OUT
    -130, // PROXY_CONNECTION_FAILED
    -137, // NAME_RESOLUTION_FAILED
]);

export function isDiscordConnectionFailure(
    channelURL: string,
    failedURL: string,
    errorCode: number,
    isMainFrame: boolean,
) {
    if (!isMainFrame || !transientErrors.has(errorCode)) return false;
    const url = URL.parse(failedURL);
    return url?.protocol === "https:" && !url.username && !url.password && url.origin === new URL(channelURL).origin;
}
