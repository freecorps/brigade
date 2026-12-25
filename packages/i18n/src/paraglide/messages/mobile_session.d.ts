export type LocalizedString = import('../runtime.js').LocalizedString;
export type Mobile_SessionInputs = {
    part: NonNullable<unknown>;
};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{ part: NonNullable<unknown> }} Mobile_SessionInputs */
/**
* | part | output |
* | --- | --- |
* | "sign_in_hint" | "New to Brigade? Create an account on the dashboard, then sign in here." |
* | "no_server" | "Enter your team's dashboard address or scan its QR code on another device." |
* | "account" | "Account" |
* | "no_workspace" | "Your account isn't in a workspace yet. Create one on the dashboard, then open Brigade again." |
* | "sign_out_title" | "Sign out of Brigade?" |
* | "sign_out_body" | "This phone stops getting pages until you sign in again." |
* | "cancel" | "Cancel" |
* | "signing_out" | "Signing out…" |
* | "pages" | "Pages on this phone" |
* | "pages_pending" | "Setting up…" |
* | "pages_on" | "Phone registered" |
* | "pages_direct" | "No relay. Test direct delivery." |
* | "pages_off" | "Notifications are off. Turn them on in Settings to be paged here." |
* | "pages_unsupported" | "Not on this phone yet" |
* | "pages_foreign" | "This instance pages through its own app, not this one. Install your company's app to be paged." |
* | "pages_failed" | "Couldn't register this phone. Brigade keeps trying." |
* | "pages_taken" | "This phone still pages the person signed in on it before you, who signed out without a connection. Brigade frees it for you once it can finish their sign-out." |
* | "pages_limit" | "You have the most phones this workspace allows registered for pages. Sign out of Brigade on a phone you no longer use, then tap Try again." |
* | "open_hint" | "Opens the incident" |
* | "assign_hint" | "Opens the members who can hold it" |
* | "pages_notice_title" | "This phone isn't paging you" |
* | "open_settings" | "Open Settings" |
* | "sign_out_body_unpaged" | "You'll need to sign in again to see incidents here." |
* | "sign_out_unsent" | "Changes you made that aren't sent yet are lost." |
* | "sign_out_kept_title" | "This phone may still get pages for you" |
* | "sign_out_kept_body" | "Brigade couldn't reach the server, so this phone keeps getting your pages until it's back online. Brigade finishes signing you out then, on its own." |
* | "sign_out_stuck_title" | "This phone may keep getting your pages" |
* | "sign_out_stuck_body" | "Brigade couldn't reach the server, nor keep your session to finish signing you out later, so it can't free this phone on its own. To stop the pages, sign in ..." |
* | "try_again" | "Try again" |
* | "offline" | "Offline" |
* | "incident_stale_hint" | "Showing this incident as last received. Changes you make are kept if you close Brigade, and sent once it's open and can reach the server." |
* | "update_sending" | "Sending…" |
* | "update_waiting" | "Not sent yet. It's kept if you close Brigade, and sent once Brigade is open and can reach the server." |
* | "show_password" | "Show password" |
* | "hide_password" | "Hide password" |
* | * | "Brigade" |
*
* @param {Mobile_SessionInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const mobile_session: ((inputs: Mobile_SessionInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Mobile_SessionInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
