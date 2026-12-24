export type LocalizedString = import('../runtime.js').LocalizedString;
export type Auth_Error_UnavailableInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Auth_Error_UnavailableInputs */
/**
* | output |
* | --- |
* | "Sign-in is temporarily unavailable. Try again in a few minutes." |
*
* @param {Auth_Error_UnavailableInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const auth_error_unavailable: ((inputs?: Auth_Error_UnavailableInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Auth_Error_UnavailableInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
